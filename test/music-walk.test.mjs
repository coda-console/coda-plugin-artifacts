// 真文件上随机走：人、另一页、助手混着剪、挪、调音量，撤、重做、去掉，中间随手重启，走完人一路撤到头。守三条规矩（设计稿「可随机检验的规矩」4、5、8）：
// - 去掉一步等于从没做过它，重做复原；做完会少了别的内容的不落，点得出是谁占着；
// - 局部剪挪不改时钟和别的轨，全部的轨一起挪不改总长；
// - 磁盘上的那份照另写的裁判核，和现在的样子一致；什么都没改着的是原件那份字节。
// MUSIC_WALKS 走几趟，MUSIC_SEED 从哪个种子起；红了的报出是哪个种子。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { index } from '../plugin/lib/music/documents.mjs';
import { project } from '../plugin/lib/timeline/plan.mjs';
import { q } from '../plugin/lib/timeline/q.mjs';
import { isAll, record } from '../plugin/lib/timeline/record.mjs';
import { split } from '../plugin/lib/timeline/split.mjs';
import { room } from './fixtures/music/make.mjs';
import { judge, song } from './fixtures/music/songs.mjs';
import { agrees, check, editsIn, untouched, xmlIn } from './support/music-check.mjs';
import { desk } from './support/music-env.mjs';
import { random } from './support/random.mjs';

const WALKS = Number(process.env.MUSIC_WALKS ?? 10), STEPS = 14;
const SEED = Number(process.env.MUSIC_SEED ?? 1);
const FILE = '曲.dawproject';
const levelsIn = (documents) => new Map([...documents].flatMap(([path, { gain, mute }]) => (path.startsWith('tracks/') ? [[`${path} gain`, gain], [`${path} mute`, mute]] : [])));
const idsIn = (documents) => editsIn(documents).map(({ id }) => id).sort();

/** `before` 里听得到、`after` 里听不到的有多长（各片段原件上的）。 */
function lost(before, after) {
  const spans = (plan) => Map.groupBy([...plan.lanes.values()].flat(), ({ clip }) => clip), still = spans(after);
  let sum = 0;
  for (const [clip, list] of spans(before)) {
    const points = [...new Set([...list, ...still.get(clip) ?? []].flatMap(({ was }) => was))].sort((a, b) => a - b);
    const inside = (pieces, x) => pieces.some(({ was: [a, b] }) => a < x && x < b);
    for (let n = 1; n < points.length; n += 1) {
      const mid = (points[n - 1] + points[n]) / 2;
      if (inside(list, mid) && !inside(still.get(clip) ?? [], mid)) sum += points[n] - points[n - 1];
    }
  }
  return sum;
}

/** 随手一个动作：{ do, time, tracks?, to? }。 */
function wish(r, plan, keys) {
  const point = (most) => { const grid = r.pick([1, 1, 4, 3]); return Math.min(most, q(Math.round(r.next() * most * grid) / grid)); };
  const [a, b] = [point(plan.length), point(plan.length)].sort((x, y) => x - y), time = [a, Math.min(b, q(a + plan.length / 3))];
  if (time[1] - time[0] < 0.01) return null;
  const tracks = [undefined, [r.pick(keys)], [r.pick(keys)], keys.slice(0, 2)][r.int(4)], whole = isAll(plan, tracks);
  return { ...(r.int(2) ? { do: 'cut', time } : { do: 'move', time, to: point(whole ? plan.length : q(plan.length - time[1] + time[0])) }), ...(tracks ? { tracks } : {}) };
}

async function walk(t, seed, count) {
  const r = random(seed), here = room(), { bytes } = song(r);
  const e = await desk(t, bytes, FILE), first = await e.now(), shape = index(first), keys = shape.tracks.map(({ key }) => key);
  const source = here.put(bytes, 'first.dawproject'), was = judge(xmlIn(source));
  const me = e.person('me', 's1'), other = e.person('other', 's3');
  const planIn = (documents) => project(shape, editsIn(documents));
  const mine = new Set(), stuck = new Set(), failed = new Set(), theirs = new Set(), last = new Map(); // 我的几步、撤不掉的、别人的、别人给各项最后定的样子
  let n = 0;
  const written = async () => {
    const now = await e.now(), out = await e.written();
    count.写 += 1;
    if (editsIn(now).length === 0 && [...levelsIn(now).values()].every((value) => value === undefined)) return check(out.equals(bytes), '什么都没改着，和原件不一样');
    const made = here.put(out, 'now.dawproject'), now2 = judge(xmlIn(made));
    untouched(was, now2, source, made, shape, now);
    return agrees(r, was, now2, shape, now);
  };
  /** 别人做完一下：记住各项最后的样子。 */
  const noted = (before, after) => { for (const [key, value] of levelsIn(after)) if (levelsIn(before).get(key) !== value) last.set(key, value); };
  /** 做不成的：文件、版本都没动，说得出话。 */
  const refused = async (work, before, version) => {
    try {
      await work();
      return false;
    } catch (error) {
      check(/[一-龥]/.test(error.message) && !/对不上|多出来|认不回来/.test(error.message), error.message);
      check(isDeepStrictEqual([...await e.now()], [...before]) && await e.version() === version, '没做成，却动了');
      count.拒 += 1;
      return true;
    }
  };
  /** 规矩 5。 */
  const clock = (before, after, { do: what, tracks }) => {
    const [a, b] = [planIn(before), planIn(after)];
    if (!isAll(a, tracks)) for (const key of keys) if (!tracks.includes(key)) assert.deepEqual(b.lanes.get(key), a.lanes.get(key), `${key} 没动它`);
    if (what === 'move' || !isAll(a, tracks)) check(a.length === b.length && (isAll(a, tracks) || isDeepStrictEqual(a.toThen([0, a.length]), b.toThen([0, b.length]))), '时钟变了');
  };
  async function edit(who, ids, before, version) {
    const wanted = wish(r, planIn(before), keys), id = `p${(n += 1)}`;
    if (!wanted || !record(planIn(before), wanted, id, editsIn(before))) return;
    if (await refused(() => who.edit(wanted, id), before, version)) return;
    ids.add(id);
    clock(before, await e.now(), wanted);
  }
  const setting = () => (r.int(2) ? { gain: r.pick([null, 0, 0.25, 0.5, 1]) } : { mute: r.pick([null, true, false]) });
  async function turn(who, way, before) {
    const any = (await who.steps())[way === 'undo' ? 0 : 1] !== null, { undone } = await who[way](), after = await e.now(), gone = idsIn(before).filter((id) => !idsIn(after).includes(id)), back = idsIn(after).filter((id) => !idsIn(before).includes(id));
    count[way] = (count[way] ?? 0) + 1;
    if (!undone.done) {
      check((undone.skipped.length > 0) === any && undone.skipped.every(({ why }) => why), '没说为什么');
      check(isDeepStrictEqual([...after], [...before]), '没做，却动了');
      if (way === 'undo') for (const { layer } of undone.skipped) failed.add(String(layer).split('/').pop());
      const held = undone.skipped.find((one) => one.held);
      if (held) count.撤不掉 += 1;
      if (held && way === 'undo') check(held.held.length > 0 && held.why, '没说谁占着');
      return;
    }
    check(gone.length + back.length <= 1, '一次动了几步');
    for (const [path, one] of after) if (before.has(path)) check(path.startsWith('tracks/') || isDeepStrictEqual(one, before.get(path)), `${path} 也变了`);
    if (gone.length === 1) check(lost(planIn(before), planIn(after)) < 1e-6, '撤完有一段听不到了');
    const newest = editsIn(before).every(({ id, order }) => id === gone[0] || order[0] < before.get(`edits/${gone[0]}`)?.order[0]);
    if (gone.length === 1 && newest) check(split(shape, editsIn(before), editsIn(after)).length === 0, '撤的是最后一步，回到做它之前，却说散开了');
  }
  for (let k = 0; k < STEPS; k += 1) {
    const before = await e.now(), version = await e.version(), plan = planIn(before);
    const act = r.int(12);
    if (act < 3) await edit(me, mine, before, version);
    else if (act === 3) await edit(other, theirs, before, version).then(async () => noted(before, await e.now()));
    else if (act === 4) await refused(() => me.level(r.pick(keys), setting()), before, version);
    else if (act < 7) {
      await turn(me, 'undo', before);
    } else if (act === 7) await turn(me, 'redo', before);
    else if (act === 8) {
      await e.restart();
      await e.open(FILE);
      check(isDeepStrictEqual([...await e.now()], [...before]), '重启以后不一样了');
    } else if (act === 9) {
      const key = r.pick(keys);
      if (!await refused(async () => e.agent([{ op: 'update', path: `tracks/${key}`, patch: setting(), ifMatch: await e.hash(`tracks/${key}`) }]), before, version)) noted(before, await e.now());
    } else if (act === 10 && editsIn(before).length > 0) {
      const { id } = r.pick(editsIn(before)), away = new Map([...before].filter(([path]) => path !== `edits/${id}`));
      const no = await refused(async () => e.agent([{ op: 'delete', path: `edits/${id}`, ifMatch: await e.hash(`edits/${id}`) }]), before, version);
      if (!no) {
        check(isDeepStrictEqual([...await e.now()], [...away]), '去掉一步，别的也变了');
        check(lost(plan, planIn(away)) < 1e-6, '去掉以后有一段听不到了');
        theirs.delete(id);
        mine.delete(id);
      }
    } else if (act >= 10) {
      const wanted = wish(r, plan, keys), id = `a${(n += 1)}`;
      if (!wanted) continue;
      const u = shape.unit, block = `[${wanted.time.map((x) => `${x}${u}`).join(':')}]`, where = wanted.tracks ? `#tracks/${wanted.tracks.join('+')}${block}` : `#time${block}`;
      const before1 = wanted.to === plan.length ? 'end' : `#time[${wanted.to}${u}]`;
      if (await refused(() => e.agent([{ op: 'set', path: `edits/${id}`, data: wanted.do === 'cut' ? { cut: where } : { move: where, before: before1 } }]), before, version)) continue;
      const after = await e.now(), { id: _, ...got } = after.get(`edits/${id}`);
      // 助手照地址写的，和人在页面上同样动一下记的是同一步。
      const { id: __, ...same } = record(plan, wanted, id, editsIn(before));
      assert.deepEqual(got.op, same.op, `${where} 换算得不一样`);
      theirs.add(id);
      clock(before, after, wanted);
    }
    await written();
  }
  // 人一路撤到头。
  for (let steps = 0; (await me.steps())[0] !== null; steps += 1) {
    check(steps < 100, '撤不到头');
    const before = await e.now();
    await turn(me, 'undo', before);
    await written();
  }
  const end = await e.now(), ids = idsIn(end);
  for (const id of theirs) check(ids.includes(id), `别人的 ${id} 没了`);
  for (const [key, value] of levelsIn(end)) check(value === last.get(key), () => `${key}：要 ${last.get(key)}，是 ${value}`);
  for (const id of mine) if (ids.includes(id)) stuck.add(id);
  for (const id of stuck) check(failed.has(id), `我的 ${id} 没撤过，却留下了`);
  count.留下 += stuck.size;
  await e.close();
  here.done();
}

test('人、另一页、助手混着改真文件：去掉谁就像没做过它，局部的不动别处，写出来和看见的一样；人撤到头，别人的一步不少', { timeout: 30 * 60_000 }, async (t) => {
  const count = { 写: 0, 拒: 0, 撤不掉: 0, 留下: 0 }, red = [];
  for (let seed = SEED; seed < SEED + WALKS; seed += 1) {
    try {
      await walk(t, seed, count);
    } catch (error) {
      red.push(`种子 ${seed}：${error.message}`.slice(0, 1500));
      if (red.length >= 3) break;
    }
  }
  t.diagnostic(`从种子 ${SEED} 起 ${WALKS} 趟，每趟 ${STEPS} 步：${JSON.stringify(count)}`);
  assert.equal(red.length, 0, red.join('\n'));
});
