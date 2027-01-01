// 三维的一处：写成地址读得回来；换了文件跟着走，可以说不准，不许认成别的。
import { isWhole } from '../plugin/lib/place.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { threeDFormat } from '../plugin/lib/formats/three-d.mjs';
import { threeDPlaces } from '../plugin/lib/formats/three-d-places.mjs';
import { quoteOf, readAt, writeAt } from '../plugin/lib/place.mjs';
import { labelsOf, fingerprint, tableOf } from '../plugin/lib/three-d/parts.mjs';
import { viewOf } from '../plugin/lib/three-d/desk.mjs';
import { words } from '../plugin/lib/three-d/draw/caption.mjs';
import { clipKey, writePoint, fromWhere } from '../plugin/lib/three-d/view.mjs';
import { CHANGES, exported, model, tagsOf } from './fixtures/three-d/changes.mjs';
import { builder, random } from './fixtures/three-d/make.mjs';

const { readPlace, follow, tell } = threeDPlaces;
const ROUNDS = Number(process.env.THREE_D_ROUNDS ?? 800);
const FILE = '小 餐厅#[1].glb';

/** 表里记上照的是哪一份原件（真的是原件的哈希；这里拿表的内容顶）。 */
const stamped = (table) => {
  table.get('model').src = createHash('sha256').update(JSON.stringify([...table])).digest('hex');
  return table;
};
const lineOf = (location, documents, v) => {
  const { path, blocks, words } = tell(location, documents);
  return writeAt({ file: FILE, v, path, blocks, words });
};
const readBack = (line, documents) => readPlace([readAt(line, [FILE])], documents);
const at = (documents, path, more = {}) => readPlace([{ path: path.split('/'), blocks: [], v: 3, ...more }], documents).location;

// ---- 写成地址，读得回来 ----

const PIECES = [' ', '  ', '[', ']', '#', '「', '」', '%', '%5B', '>', ' >> ', '@', '.', '(', ',', '/', '\\', '\n', '\t', ' ', '椅', 'a', '1', '2', 's', ' 1.3s', '第', '段', '›', '🪑'];
const nasty = (r) => Array.from({ length: r.int(r.chance(0.05) ? 90 : 7) }, () => r.pick(PIECES)).join('');

test('随机：一件、一点、一刻写成地址，读回来是同一处，再写一字不差', (t) => {
  let count = 0;
  for (let seed = 1; seed <= ROUNDS; seed += 1) {
    const r = random(seed);
    const m = model(r);
    const names = [...m.top.kids, m.top].map((x) => {
      if (r.chance(0.7)) x.name = nasty(r);
      return x.name;
    });
    const documents = stamped(exported(m).table);
    const clips = Array.from({ length: r.int(4) }, () => ({ name: r.chance(0.2) && names.length ? names[0] : nasty(r), duration: 3 }));
    documents.get('model').clips = clips;
    if (documents.get('model').over) continue;
    const paths = [...documents.keys()];
    for (let n = 0; n < 6; n += 1) {
      const path = r.pick(paths);
      const more = {};
      if (r.chance(0.6)) more.point = [r.int(2000) / 7 - 140, -r.next() / 1000, r.next() * 1e5];
      if (clips.length && r.chance(0.5)) Object.assign(more, { clip: clipKey(clips, r.int(clips.length)), time: r.int(400) / 100 });
      const location = { ...at(documents, path), ...more };
      const line = lineOf(location, documents, 3);
      const why = `种子 ${seed}：${JSON.stringify(line)}`;
      assert.doesNotMatch(line, /[\n\r\u2028\u2029]/, why);
      const spot = readBack(line, documents);
      assert.equal(spot.location.part, path, why);
      assert.equal(spot.location.clip, location.clip, why);
      assert.equal(spot.location.time, location.time, why);
      assert.equal(spot.location.point && writePoint(spot.location.point), location.point && writePoint(location.point), why);
      assert.equal(lineOf(spot.location, documents, 3), line, why);
      count += 1;
    }
  }
  t.diagnostic(`往返 ${count} 处`);
  assert.ok(count > ROUNDS);
});

// ---- 换了文件 ----

const near = (a, b) => a.every((v, k) => Math.abs(v - b[k]) <= 0.02 * Math.max(Math.abs(v), Math.abs(b[k]), 1e-9));
/** 同 three-d-follow：认到的和暗记对不上时，改完的文件本来分不分得出。 */
function tellable(before, after, id, to) {
  const tags = tagsOf(before, id);
  const p = before.table.get(id);
  const reach = 0.005 * Math.hypot(...before.table.get('model').box.size);
  const has = (x) => [x.name === p.name, Math.hypot(...p.box.center.map((v, k) => v - x.box.center[k])) <= reach, near(fingerprint(p), fingerprint(x))];
  const truth = [...after.table.keys()].filter((k) => k !== 'model' && tagsOf(after, k).some((x) => tags.includes(x))).map((k) => has(after.table.get(k)));
  const got = has(after.table.get(to));
  const better = truth.some((x) => x.every((v, k) => v || !got[k]) && x.some((v, k) => v && !got[k]));
  return !(got[2] && (got[0] || got[1]) && !better);
}

/** 一份模型在外面连改几次，批注一步步跟着走。 */
function chain(seed, tally) {
  const r = random(seed);
  const m = model(r);
  const kinds = Object.keys(CHANGES);
  let now = exported(m);
  stamped(now.table);
  if (now.table.get('model').over) return;
  const paths = [...now.table.keys()].filter((path) => path !== 'model');
  let spots = paths.slice(0, 12).map((path) => ({ location: { ...at(now.table, path), point: [0.1, 0.2, 0.3] }, seen: now }));
  const history = [now];
  for (let step = 0; step < 4; step += 1) {
    let next;
    if (r.chance(0.12) && history.length > 1) next = r.pick(history); // 换回以前的那一份
    else {
      for (let n = 1 + r.pick([0, 0, 0, 1, 2]); n > 0; n -= 1) CHANGES[r.pick(kinds)](r, m);
      next = exported(m);
      stamped(next.table);
    }
    if (next.table.get('model').over) return;
    const documents = { before: now.table, after: next.table };
    const change = { path: 'model', before: now.table.get('model'), after: next.table.get('model'), documents };
    spots = spots.map(({ location, seen }) => {
      const went = follow(location, change).location;
      tally.parts += 1;
      const why = `种子 ${seed} 第 ${step + 1} 步 ${location.part}`;
      if (went.sure === 'guess') {
        // 说不准的：停在最后认得的那一份，不换号。
        tally.unsure += 1;
        assert.equal(went.part, location.part, why);
        assert.equal(went.src, location.src, why);
        return { location: went, seen };
      }
      // 认出来了：和它上一次准的那一份比。
      assert.equal(went.src, next.table.get('model').src.slice(0, 16), why);
      assert.ok(next.table.has(went.part), why);
      const was = tagsOf(seen, location.part);
      if (tagsOf(next, went.part).some((tag) => was.includes(tag))) tally.right += 1;
      else if (seen === now && tellable(seen, next, location.part, went.part)) tally.wrong.push(`${why} 认成 ${went.part}${went.sure ? '' : '，还说是准的'}`);
      else if (seen !== now && seen.table.get('model').src !== next.table.get('model').src) tally.wrong.push(`${why} 隔着认错`);
      else tally.same += 1;
      return { location: went, seen: next };
    });
    now = next;
    history.push(next);
  }
}

test('随机：连改几次，打乱、改名、挪、删、加双胞胎、换回旧的：不认成别的', (t) => {
  const tally = { parts: 0, right: 0, unsure: 0, same: 0, wrong: [] };
  for (let seed = 1; seed <= ROUNDS; seed += 1) chain(seed, tally);
  t.diagnostic(`件次 ${tally.parts}，认对 ${tally.right}，说不准 ${tally.unsure}，文件里本来分不出 ${tally.same}，认错 ${tally.wrong.length}`);
  assert.deepEqual(tally.wrong.slice(0, 5), []);
  assert.ok(tally.right > tally.parts * 0.6, `说不准的太多：认对 ${tally.right} / ${tally.parts}`);
});

// ---- 一条一条的 ----

const flatTable = (parts, src, clips = []) => new Map([
  ['model', { src: src.repeat(64).slice(0, 64), box: { center: [0, 0, 0], size: [100, 10, 10] }, clips, shape: 'whole' }],
  ...Object.entries(parts).map(([id, [name, x, tris = 12, up = null]], n) => [`parts/${id}`, { name, up, at: n, tris, box: { center: [x, 0, 0], size: [1, 1, 1] }, nodes: [Number(id)], count: 1, lacks: [], shape: `${tris}` }]),
]);
const step = (before, after) => ({ path: 'model', before: before.get('model'), after: after.get('model'), documents: { before, after } });

test('认得出的换号：记上新的一份和新的叫法；改了名是推的，往后一直算推的', () => {
  const v1 = flatTable({ 1: ['椅子', 0], 2: ['桌子', 10, 40] }, 'a');
  const v2 = flatTable({ 5: ['凳子', 0], 2: ['桌子', 10, 40] }, 'b');
  const location = { ...at(v1, 'parts/1'), point: [1, 2, 3], hidden: ['parts/2', 'parts/9'] };
  const { location: went, touched } = follow(location, step(v1, v2));
  assert.deepEqual(went, { part: 'parts/5', src: 'b'.repeat(16), words: '凳子', point: [1, 2, 3], hidden: ['parts/2'], sure: 'likely' });
  assert.equal(touched, true);
  const back = follow(went, step(v2, v1)).location;
  assert.equal(back.part, 'parts/1');
  assert.equal(back.sure, 'likely');
});

test('认不出的：说不准，号和原件停在原来那一版；原件换回来了才接着认', () => {
  const v1 = flatTable({ 1: ['椅子', 0] }, 'a');
  const v2 = flatTable({ 7: ['凳子', 50] }, 'b');
  const v3 = flatTable({ 1: ['凳子', 0] }, 'c');
  const location = at(v1, 'parts/1');
  const lost = follow(location, step(v1, v2));
  assert.deepEqual(lost, { location: { ...location, sure: 'guess' }, touched: true, rough: true });
  // 号 1 在 v3 里又有人占着：不认
  assert.deepEqual(follow(lost.location, step(v2, v3)), { location: lost.location, touched: false });
  assert.deepEqual(follow(lost.location, step(v3, v1)).location, { ...location, sure: 'likely' });
});

test('中间漏了一步（起点不是位置记着的那一份）、拿不到整份的表：说不准，不照号认', () => {
  const [v1, v2, v3] = ['a', 'b', 'c'].map((src) => flatTable({ 1: ['椅子', 0] }, src));
  const location = at(v1, 'parts/1');
  assert.equal(follow(location, step(v2, v3)).location.sure, 'guess');
  const { documents, ...bare } = step(v1, v2);
  assert.equal(follow(location, bare).location.sure, 'guess');
  assert.equal(follow(location, bare).location.src, location.src);
});

test('不知道改之前的：对得上就是它、没记原件的记上；对不上是 missed', () => {
  const [v1, v2] = [flatTable({ 1: ['椅子', 0] }, 'a'), flatTable({ 1: ['椅子', 0] }, 'b')];
  const location = at(v1, 'parts/1');
  const re = (where, table) => follow(where, { path: 'model', after: table?.get('model') ?? null });
  assert.deepEqual(re(location, v1), { location, touched: false });
  assert.equal(re(location, v2).missed, true);
  assert.equal(re(location, null).missed, true);
  const { src, ...page } = location;
  assert.deepEqual(re(page, v1).location, location);
});

test('整个模型、别的文档：原样', () => {
  const [v1, v2] = [flatTable({ 1: ['椅子', 0] }, 'a'), flatTable({ 7: ['凳子', 50] }, 'b')];
  for (const location of [{}, { whole: true }, { part: 'model', src: 'aaaaaaaaaaaaaaaa' }, null]) {
    assert.equal(follow(location, step(v1, v2)).location, location);
  }
  // 带着一点的跟一步：模型还是那副形状，点照旧、记上新的一份。
  const point = { part: 'model', src: 'aaaaaaaaaaaaaaaa', point: [1, 2, 3] };
  assert.deepEqual(follow(point, step(v1, v2)), { location: { ...point, src: 'b'.repeat(16) }, touched: false });
  const location = at(v1, 'parts/1');
  assert.equal(follow(location, { ...step(v1, v2), path: 'parts/1' }).location, location);
});

test('动画的段照两版对着认：「第几段」的号换了文件不照着取', () => {
  const clips = (...list) => list.map((one) => {
    const [name, long = 2] = [one].flat();
    return { name, long };
  });
  const went = (was, now, clip, part = 'parts/1') => {
    const [v1, v2] = [flatTable({ 1: ['椅子', 0] }, 'a', was), flatTable({ 1: ['椅子', 0] }, 'b', now)];
    return follow({ ...at(v1, 'parts/1'), part, clip, time: 1.3 }, step(v1, v2)).location.clip;
  };
  const two = clips('Walk', ['Walk', 3], 'Idle');
  // 删掉第二段 Walk：说在它上面的是没了，不是顶上来的 Idle；剩下那段只此一段了，叫回名字
  assert.equal(went(two, clips('Walk', 'Idle'), '第2段'), '');
  assert.equal(went(two, clips('Walk', 'Idle'), '第1段'), 'Walk');
  // 两段一模一样的删掉一段：分不出删的是哪一段，两边的都当没了
  const alike = clips('Walk', 'Walk', 'Idle');
  assert.equal(went(alike, clips('Walk', 'Idle'), '第2段'), '');
  assert.equal(went(alike, clips('Walk', 'Idle'), '第1段'), '');
  // 没记动作的同名等长段分不开，原位置也不能用来认。
  assert.equal(went(alike, clips('Walk', 'Walk', 'Idle', 'Run'), '第2段'), '');
  assert.equal(went(alike, clips('Idle', 'Run', 'Walk', 'Walk'), '第1段'), '');
  // 名字、长度只此一段：挪到哪儿叫哪儿
  assert.equal(went(clips('Idle', ['', 3]), clips(['', 3], 'Idle'), '第2段'), '第1段');
  assert.equal(went(clips('Walk', 'Idle'), clips('Walk', 'Walk', 'Idle'), 'Idle'), 'Idle');
  // 只是长短变了：名字两边都只此一段
  assert.equal(went(clips('Walk'), clips(['Walk', 5]), 'Walk'), 'Walk');
  assert.equal(went(clips(''), clips(['', 5]), '第1段'), '第1段');
  // 改了名又没有别的凭据：没了；没了的往后一直没了
  assert.equal(went(clips('Walk'), clips(['Run', 5]), 'Walk'), '');
  assert.equal(went(clips('Walk'), clips('Walk', 'Run'), ''), '');
  // 整个模型上带着一点的也跟
  assert.equal(went(two, clips('Walk', 'Idle'), '第2段', 'model'), '');
});

test('整个模型上只带时刻的也跟；没了的写成地址、读回来、接着跟都不出错', () => {
  const v1 = flatTable({ 1: ['椅子', 0] }, 'a', [{ name: 'Walk', long: 2 }, { name: 'Walk', long: 3 }, { name: 'Idle', long: 2 }]);
  const v2 = flatTable({ 1: ['椅子', 0] }, 'b', [{ name: 'Walk', long: 2 }, { name: 'Idle', long: 2 }]);
  const timed = { part: 'model', src: 'a'.repeat(16), clip: '第1段', time: 1.3 };
  assert.deepEqual([tell(timed, v1).moves, tell(timed).moves, tell(timed).docs], [true, true, ['model']]);
  // 时刻没有坐标可挪：模型换了形状也不标推的
  v2.get('model').shape = 'changed';
  const moved = follow(timed, step(v1, v2));
  assert.deepEqual(moved, { location: { ...timed, src: 'b'.repeat(16), clip: 'Walk' }, touched: false });

  const gone = follow({ ...timed, clip: '第2段' }, step(v1, v2));
  const lost = gone.location;
  assert.deepEqual(gone, { location: { ...timed, src: 'b'.repeat(16), clip: '' }, touched: true });
  assert.deepEqual([tell(lost).docs, tell(lost).note], [['model'], '当时那段动画找不到了']);
  assert.equal(tell(lost).blocks, undefined);
  const told = tell(lost, v2);
  assert.deepEqual([told.blocks, told.note], [['Walk 0s'], '当时那段动画找不到了']);
  assert.deepEqual([readBack(lineOf(lost, v2, 2), v2).location.clip, readBack(lineOf(lost, v2, 2), v2).location.time], ['Walk', 0]);
  assert.equal(follow(lost, step(v2, v1)).location.clip, '');
  // 一段动画都没有了：地址上不写时刻，那一句照说
  const still = flatTable({ 1: ['椅子', 0] }, 'c', []);
  assert.deepEqual([tell(lost, still).blocks, tell(lost, still).docs, tell(lost, still).note], [undefined, ['model'], '当时那段动画找不到了']);
  // 起点不是记着的那一份：号不作数
  assert.equal(follow({ ...timed, src: 'f'.repeat(16) }, step(v1, v2)).location.clip, '');
});

test('tell：整个模型不跟；一件要整份的表；说不准照位置和手上这一版', () => {
  const [v1, v2] = [flatTable({ 1: ['椅子', 0] }, 'a'), flatTable({ 1: ['凳子', 0] }, 'b')];
  assert.deepEqual(tell({}), { docs: [], moves: false, path: [] });
  assert.deepEqual(tell({ part: 'model', point: [1, 2, 3] }), { docs: ['model'], moves: true, path: ['model'], blocks: ['1,2,3'] });
  assert.deepEqual(tell({ part: 'model' }), { docs: [], moves: false, path: [] });
  const location = { ...at(v1, 'parts/1'), turn: { yaw: -0.8, pitch: 0.5, dist: 3, target: [0, 0, 0] }, hidden: ['parts/1'] };
  const told = tell(location, v1);
  assert.deepEqual(told, { docs: ['model'], moves: true, wide: true, path: ['parts', '1'], note: '从左前上方看的；当时藏着 1 件', words: '椅子' });
  const stale = tell(location, v2);
  assert.equal(stale.sure, 'guess');
  assert.equal(stale.words, '椅子');
  assert.equal(tell({ ...location, sure: 'likely' }, v1).sure, 'likely');
  assert.equal(tell({ ...location, sure: '胡写' }, v1).sure, undefined);
  for (const junk of [{ part: 'parts/x' }, { part: 3 }, { part: 'parts/1', point: ['a'], clip: 3, time: -1, turn: {}, hidden: 'x', words: 5 }]) assert.doesNotThrow(() => tell(junk, v1));
});

test('从哪看的', () => {
  const d = (yaw, pitch = 0) => fromWhere({ yaw: yaw * Math.PI / 180, pitch: pitch * Math.PI / 180 });
  assert.deepEqual([d(0), d(45), d(90), d(135), d(180), d(-180), d(-90), d(-45), d(405)], ['前方', '右前方', '右方', '右后方', '后方', '后方', '左方', '左前方', '右前方']);
  assert.deepEqual([d(0, 30), d(0, -30), d(0, 70), d(0, -70)], ['前上方', '前下方', '顶上', '底下']);
  assert.equal(fromWhere(undefined), undefined);
});

test('readPlace：编号要带版本，短写认名字，对不上的回一句话', () => {
  const documents = flatTable({ 1: ['椅子', 0], 2: ['靠背', 0, 12, 1], 3: ['椅子', 10], 4: ['桌子', 20] }, 'a', [{ name: 'Walking', duration: 2 }]);
  const spot = readPlace([{ path: ['parts', '2'], blocks: ['1,2,3', 'Walking 1.3s'], v: 2, words: '椅子 1 › 靠背' }], documents);
  assert.deepEqual(spot, { anchor: '', label: '椅子 1 › 靠背', location: { part: 'parts/2', src: 'a'.repeat(16), words: '椅子 1 › 靠背', point: [1, 2, 3], clip: 'Walking', time: 1.3 } });
  assert.equal(readPlace([{ short: '靠背' }], documents).location.part, 'parts/2');
  assert.equal(readPlace([{ short: '椅子 2' }], documents).location.part, 'parts/3');
  assert.equal(readPlace([{ short: '整个模型' }], documents).location.part, 'model');
  assert.equal(readPlace([{ path: [], blocks: [] }], documents).location.part, 'model');
  const code = (list, table = documents) => {
    try {
      readPlace(list, table);
    } catch (error) {
      return `${error.code} ${error.message}`;
    }
    return 'ok';
  };
  const one = (more) => code([{ path: ['parts', '2'], blocks: [], v: 2, ...more }]);
  assert.match(one({ v: undefined }), /^invalid .*要带 @版本/);
  assert.match(one({ words: '椅子 2 › 靠背' }), /^invalid 对不上.*椅子 1 › 靠背/);
  assert.match(one({ path: ['parts', '9'] }), /^not_found 第 2 版里没有 parts\/9/);
  assert.match(one({ path: ['layers', '9'] }), /^invalid/);
  assert.match(one({ blocks: ['1,2,3', '1,2,3'] }), /^invalid 一处只写一个点/);
  assert.match(one({ blocks: ['Running 1s'] }), /^not_found .*Running/);
  assert.match(one({ blocks: ['hello'] }), /^invalid 方括号里/);
  assert.match(code([{ short: '椅子' }]), /^invalid .*有 2 件/);
  assert.match(code([{ short: '床' }]), /^not_found/);
  assert.match(code([{ short: 'parts/2' }]), /^invalid .*版/);
  assert.match(code([{ short: '整个模型' }, { short: '桌子' }]), /^invalid .*整份的要单独说/);
  // 账上记着的：这一版认不出的不收
  const known = spot.location;
  assert.equal(code([{ location: known }]), 'ok');
  assert.match(code([{ location: { ...known, sure: 'guess' } }]), /^not_found 说不准/);
  assert.match(code([{ location: known }], flatTable({ 2: ['靠背', 0] }, 'b')), /^not_found 说不准/);
  const { src, ...page } = known;
  assert.deepEqual(readPlace([{ location: page }], documents).location, known);
  assert.equal(labelsOf(documents).get('parts/2').path, '椅子 1 › 靠背');
});

test('太长的叫法：位置上缩写着记，整行地址照样读得回来', () => {
  const documents = flatTable({ 1: ['很长的名字'.repeat(40), 0], 2: ['靠背', 0, 12, 1] }, 'a');
  const location = at(documents, 'parts/2');
  assert.ok(location.words.length < 200);
  assert.match(location.words, /靠背$/);
  assert.equal(readBack(lineOf(location, documents, 3), documents).location.part, 'parts/2');
});

// ---- 一句话说几处 ----

test('两处一起读得进：头一处在 location，其余在 places；整个模型、又没带点的要单独说', () => {
  const v1 = flatTable({ 1: ['椅子', 0], 2: ['桌子', 10, 40] }, 'a');
  const one = (id) => ({ path: ['parts', String(id)], blocks: [], v: 3 });
  const whole = (blocks = []) => ({ path: [], blocks, v: 3 });
  const both = readPlace([one(1), one(2)], v1);
  assert.equal(both.label, '椅子 等 2 处');
  assert.equal(both.location.part, 'parts/1');
  assert.deepEqual(both.places.map((place) => place.part), ['parts/2']);
  assert.throws(() => readPlace([whole(), one(1)], v1), /整份的要单独说/);
  assert.equal(readPlace([whole(['1,2,3']), one(1)], v1).places.length, 1);
  // 整个模型上只记着藏了什么、没带点的：还是整份的，和别的一起给要拒；单独给收得下，说的照旧是整个模型。
  const hiding = { location: { part: 'model', src: v1.get('model').src, hidden: ['parts/2'] } };
  assert.throws(() => readPlace([hiding, one(1)], v1), /整份的要单独说/);
  const alone = readPlace([hiding], v1);
  assert.deepEqual([alone.location, alone.places], [hiding.location, undefined]);
  assert.equal(isWhole(threeDFormat.tell(alone.location, v1)), true);
  assert.equal(threeDFormat.manyPlaces, 12);
  const many = flatTable(Object.fromEntries(Array.from({ length: 13 }, (_, n) => [n + 1, [`件${n}`, n * 5]])), 'a');
  assert.equal(readPlace(Array.from({ length: 13 }, (_, n) => one(n + 1)), many).places.length, 11);
});

test('换了号以后，当时藏着的、只看着的跟着换号，推的也算；整个模型上的也跟', () => {
  const v1 = flatTable({ 1: ['椅子', 0], 2: ['桌子', 10, 40], 3: ['灯', 20, 6] }, 'a');
  const v2 = flatTable({ 7: ['椅子', 0], 2: ['桌子', 10, 40], 3: ['灯', 20, 6] }, 'b');
  const src = 'a'.repeat(16), next = 'b'.repeat(16);
  const moved = (location, change = step(v1, v2)) => follow(location, change).location;
  // 1 → 7 是推的：看法照样带过去。
  assert.deepEqual(moved({ part: 'parts/2', src, hidden: ['parts/1', 'parts/3'] }).hidden, ['parts/7', 'parts/3']);
  assert.deepEqual(moved({ part: 'parts/2', src, solo: ['parts/1', 'parts/3'] }).solo, ['parts/7', 'parts/3']);
  // 认不到的（椅子没了）露出来；只看着的里头有一件认不到，就不再只看着。
  const without = step(v1, flatTable({ 2: ['桌子', 10, 40], 3: ['灯', 20, 6] }, 'b'));
  assert.deepEqual(moved({ part: 'parts/2', src, hidden: ['parts/1', 'parts/3'] }, without).hidden, ['parts/3']);
  assert.equal('solo' in moved({ part: 'parts/2', src, solo: ['parts/1', 'parts/3'] }, without), false);
  // 整个模型上的一点，和没带点的整个模型。
  for (const more of [{ point: [1, 2, 3] }, {}]) {
    const whole = { part: 'model', src, ...more, hidden: ['parts/1', 'parts/3'] };
    assert.deepEqual(follow(whole, step(v1, v2)), { location: { part: 'model', src: next, ...more, hidden: ['parts/7', 'parts/3'] }, touched: false });
    assert.equal(tell(whole).moves, true);
  }
  // 拿不到整份的表：一个都不认。
  const { documents, ...bare } = step(v1, v2);
  assert.equal('hidden' in moved({ part: 'model', src, point: [1, 2, 3], hidden: ['parts/3'] }, bare), false);
  // 说不准是哪件的：号和原件停在原来那一版，藏着的也照旧。
  const v3 = flatTable({ 9: ['凳子', 50] }, 'c');
  assert.deepEqual(moved({ part: 'parts/1', src, hidden: ['parts/3'] }, step(v1, v3)).hidden, ['parts/3']);
});

test('随机：位置里有没有 hidden、solo，不影响认到哪一件', () => {
  for (let seed = 1; seed <= 200; seed += 1) {
    const r = random(seed);
    const m = model(r);
    const before = stamped(exported(m).table);
    for (let n = r.int(3) + 1; n > 0; n -= 1) r.pick(Object.values(CHANGES))(r, m);
    const after = stamped(exported(m).table);
    if (before.get('model').over || after.get('model').over) continue;
    const paths = [...before.keys()].filter((path) => path !== 'model');
    if (paths.length === 0) continue;
    const bare = { ...at(before, r.pick(paths)), ...(r.chance(0.5) ? { point: [1, 2, 3] } : {}) };
    const some = () => Array.from({ length: 1 + r.int(4) }, () => r.pick(paths));
    const full = { ...bare, hidden: some(), solo: some() };
    const [a, b] = [bare, full].map((location) => follow(location, step(before, after)));
    const { hidden, solo, ...rest } = b.location;
    // 说不准的：两列停在原来那一版，和号一起。
    assert.deepEqual({ ...b, location: rest }, a, `种子 ${seed}`);
  }
});

test('「第几段」也只在它那一版里作数：那件认不出的批注，写地址、画图都说段找不到了，不落到顶上来的那一段', () => {
  const part = (name) => ({ name, up: null, at: 0, nodes: [1], box: { center: [0, 0, 0], size: [1, 1, 1] }, tris: 4, bone: false, count: 0, lacks: [] });
  const made = (src, clips, parts) => new Map([
    ['model', { src: src.repeat(64).slice(0, 64), box: { center: [0, 0, 0], size: [9, 9, 9] }, clips: clips.map((name) => ({ name, long: 2 })) }],
    ...parts,
  ]);
  // 两段重名的叫「第1段」「第2段」；换过的一份里第二段删了、那一件也没了。
  const before = made('a', ['Walk', 'Walk', 'Idle'], [['parts/1', part('旗')]]);
  const after = made('b', ['Walk', 'Idle'], []);
  const location = { part: 'parts/1', src: before.get('model').src.slice(0, 16), words: '旗', clip: '第2段', time: 1 };
  const went = follow(location, { path: 'model', before: before.get('model'), after: after.get('model'), documents: { before, after } }).location;
  assert.deepEqual([went.sure, went.src, went.clip], ['guess', location.src, '第2段'], '前提：那件认不出，位置停在原来那一版');

  const told = tell(went, after);
  assert.match(told.note, /当时那段动画找不到了/);
  assert.deepEqual(told.blocks, ['Walk 0s'.replace('Walk', clipKey(after.get('model').clips, 0))]);
  const { view } = { view: viewOf(after, { place: went }) };
  assert.deepEqual([view.clip, view.time, view.changed], [clipKey(after.get('model').clips, 0), 0, 'gone']);
  assert.match(words({ view }), /当时那段动画找不到了/);

  // 原来那一份在手上：一切照旧。
  const same = tell(went, before);
  assert.deepEqual([same.blocks, same.note], [['第2段 1s'], undefined]);
  assert.deepEqual([viewOf(before, { place: went }).clip, viewOf(before, { place: went }).changed], ['第2段', undefined]);
  // 没记照哪一份说的：当是手上这一份。有名字的照名字找，不看是哪一份。
  const { src, ...unsigned } = went;
  assert.equal(tell(unsigned, after).note, undefined);
  assert.deepEqual(tell({ ...went, clip: 'Idle' }, after).blocks, ['Idle 1s']);
  // 整个模型上的同一个判法。
  assert.match(tell({ part: 'model', src: went.src, clip: '第2段', time: 1 }, after).note, /当时那段动画找不到了/);
});

test('叫法最多 200 字，留末尾几层：照抄那一行还是那一件；写全的、写截过的都查得到', () => {
  // 两条各一百多层、下面几层叫法一样，末了各有一件「把手」。
  const b = builder();
  const leaf = () => b.node({ name: '把手', translation: [9, 0, 0], mesh: b.mesh([b.shape([1, 1, 1], 4)]) });
  const chain = (top) => {
    let node = leaf();
    for (let n = 0; n < 120; n += 1) node = b.node({ name: `第${n}层` }, [node, b.node({ name: `垫${n}`, translation: [0, 2 * n + 2, 0], mesh: b.mesh([b.shape([1, 1, 1], 6)]) })]);
    return b.node({ name: top }, [node, b.node({ name: `${top}的底`, translation: [0, 0, 5], mesh: b.mesh([b.shape([2, 2, 2], 8)]) })]);
  };
  const long = '名'.repeat(300);
  b.roots(b.node({ name: 'room' }, [chain('左边'), chain('右边'), b.node({ name: long, translation: [0, 0, -9], mesh: b.mesh([b.shape([1, 2, 3], 10)]) })]));
  const documents = threeDFormat.parse(b.bytes()).documents;
  const names = labelsOf(documents);
  assert.ok([...names.values()].every((one) => one.path.length <= 200), '有超过 200 字的');
  const handles = [...documents].filter(([, data]) => data.name === '把手').map(([path]) => path);
  const [left] = handles;
  assert.equal(handles.length, 2);
  assert.match(names.get(left).path, /^… › 第\d+层 › .*第0层 › 把手$/);
  assert.equal(names.get(left).path, names.get(handles[1]).path);
  // 节点名读表时就只留前 200 字（MOST_NAME）。
  const [longest] = [...documents].find(([, data]) => data.name === long.slice(0, 200));
  assert.equal(names.get(longest).path, '名'.repeat(200));
  const read = threeDFormat.agent.read(new Map([...documents].map(([path, data]) => [path, { data }])), { file: 'a.glb', v: 1, ids: [left, longest] });
  for (const part of read.parts) {
    const back = threeDPlaces.readPlace([readAt(part.at, ['a.glb'])], documents).location;
    assert.match(part.at, new RegExp(`#${back.part}「`));
  }
  const full = names.get(left).full;
  assert.match(full, /^左边 › 第119层 › /);
  const at = (short) => threeDPlaces.readPlace([{ short }], documents).location.part;
  assert.equal(at(full), left);
  assert.throws(() => at(names.get(left).path), /有 2 件/);
  assert.equal(threeDPlaces.readPlace([readAt(`a.glb@1#${left}「${quoteOf(full)}」`, ['a.glb'])], documents).location.part, left);
});
