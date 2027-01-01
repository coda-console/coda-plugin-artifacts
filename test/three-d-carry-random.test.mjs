// 随机第 4 条：中间随便换文件（只另存、改别处、挪某一件、加一件、拿走一件、换形状、改名、重新编号、放回更早写出的那份），
// 退成了的那一件没认错、数没错；退不成的文件一个字节不变；照记录重建的账和当场记的，每一步都一样。
// 对照是另一本流水（support/three-d-replay.mjs），照节点身上的记号认，不借 carry.mjs。
// 账只记到倒数第四次换文件：另有换得勤的一组（两条栈），每换一次、每轮收尾，每条栈一路退到底再重做回来，当场记的和重建的步步对照。
// ROUNDS、FROM：跑几轮、从哪个种子起，量大时拆开并行。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { threeDFormat } from '../plugin/lib/formats/three-d.mjs';
import { ledgerFor, ledgerOf, PASSED } from '../plugin/lib/steps.mjs';
import { act } from '../plugin/lib/three-d/acts.mjs';
import { factsOf, itemsOf, put, setItem, sizeOf } from '../plugin/lib/three-d/edit.mjs';
import { formOf } from '../plugin/lib/three-d/parts.mjs';
import { builder } from './fixtures/three-d/make.mjs';
import { random } from './support/random.mjs';
import { editable, hash, permuted } from './support/three-d-edit.mjs';
import { replay } from './support/three-d-replay.mjs';

const ROUNDS = Number(process.env.ROUNDS ?? 400), FROM = Number(process.env.FROM ?? 1), EACH = 100, STEPS = 14;
const clone = (value) => JSON.parse(JSON.stringify(value));
const NAMES = ['椅子', '椅子', '桌子', '灯', ''];
const USUAL = { length: STEPS, stacks: ['st'], picks: ['put', 'put', 'put', 'agent', 'swap', 'swap', 'undo', 'undo', 'undo', 'redo'] };
/** 换得勤的：一轮换上十来回，步一批批过线。 */
const OFTEN = { length: 30, stacks: ['st', 'st2'], picks: ['put', 'put', 'put', 'agent', 'swap', 'swap', 'swap', 'undo', 'undo', 'redo'] };
/** 一步最多跨过几次外面动文件（steps.mjs 的 CROSSES，这里另写一遍当对照）。 */
const CROSSES = 3;

/** 一屋子东西：几样家具摆好多份，有的上面还放着别的。 */
function room(r) {
  const b = builder();
  const woods = [[0.5, 0.25, 0.1, 1], [0.1, 0.1, 0.1, 1]].map((baseColorFactor) => {
    const k = b.material('wood');
    b.json.materials[k] = { name: 'wood', pbrMetallicRoughness: { baseColorFactor, roughnessFactor: 0.8 } };
    return k;
  });
  const shapes = [[0.6, 1, 0.6], [2, 0.1, 1], [0.3, 0.4, 0.2]].map((size, k) => b.mesh([...(k === 1 ? [0, 1] : [0])].map((n) => ({ ...b.shape(size, 12), material: woods[(n + k) % 2] })), `m${k}`));
  const one = (depth) => b.node({ name: r.pick(NAMES), mesh: r.pick(shapes), translation: [r.int(9) - 4, r.int(3), r.int(9) - 4], ...(r.int(3) ? {} : { rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2] }) },
    depth < 2 ? Array.from({ length: r.pick([0, 0, 1, 2]) }, () => one(depth + 1)) : []);
  const all = Array.from({ length: 2 + r.int(4) }, () => one(0));
  b.roots(...(r.int(2) ? [b.node({ name: '房间' }, all)] : all));
  return b.finish();
}

const VALUES = {
  'move.0': [null, 0.5, -0.25, 1.37], 'move.1': [null, 0.5, 1], 'move.2': [null, -1, 0.123], rotate: [null, [0, 15, 0], [30, 0, 45], [0, 90, 0]], scale: [null, 0.5, 2, 1.3],
  'paint.0.color': [null, '#2244cc', '#cc2222'], 'paint.0.rough': [null, 0.3], 'paint.0.metal': [null, 0.7], 'paint.0.plain': [null, true], 'paint.1.color': [null, '#22cc44'],
};
function someSet(r, documents) {
  const paths = [...documents.keys()], out = {};
  for (let n = 1 + r.int(3); n > 0; n -= 1) {
    const path = r.pick(paths), { looks = [] } = documents.get(path);
    const items = Object.keys(VALUES).filter((item) => { const [head, k, field] = item.split('.'), look = looks[k]; return head !== 'paint' || (look && !look.fixed && (field !== 'plain' || (look.pic && !look.keep))); });
    const item = r.pick(items);
    out[path] = { ...out[path], [item]: r.pick(VALUES[item]) };
  }
  return out;
}

const reached = (json) => { const out = new Set(json.scenes[json.scene ?? 0].nodes); for (const i of out) for (const child of json.nodes[i].children ?? []) out.add(child); return [...out].filter((i) => json.nodes[i].extras?.tag !== undefined); };
/** 外面的脚本：改一样，原地改。一件都不剩的不改。 */
const SCRIPTS = {
  只另存: (json, r) => { json.asset.generator = `script ${r.int(1e9)}`; },
  改别处的色: (json, r) => {
    if (!json.materials?.length) return;
    const one = r.pick(json.materials);
    one.pbrMetallicRoughness = { ...one.pbrMetallicRoughness, baseColorFactor: [r.next(), r.next(), r.next(), 1] };
  },
  挪某一件: (json, r) => {
    const node = json.nodes[r.pick(reached(json))], by = [r.next() - 0.5, r.next(), 0.3];
    if (node.matrix) node.matrix = node.matrix.map((v, k) => (k > 11 && k < 15 ? v + by[k - 12] : v));
    else node.translation = (node.translation ?? [0, 0, 0]).map((v, k) => v + by[k]);
  },
  转某一件: (json, r) => { const node = json.nodes[r.pick(reached(json))]; if (!node.matrix) node.rotation = [0, 0.6, 0, 0.8]; },
  加一件: (json, r) => {
    const like = json.nodes[r.pick(reached(json))];
    const made = json.nodes.push({ name: like.name, mesh: r.int(json.meshes.length), translation: r.int(3) ? [r.int(7) - 3, 0, r.int(7) - 3] : like.translation ?? [0, 0, 0], extras: { tag: `n${r.int(1e9)}` } }) - 1;
    const to = r.int(2) ? json.nodes[r.pick(reached(json).filter((i) => i !== made))] : json.scenes[json.scene ?? 0];
    if (to.nodes) to.nodes.push(made);
    else (to.children ??= []).push(made);
  },
  拿走一件: (json, r) => {
    const all = reached(json), gone = r.pick(all), joints = new Set((json.skins ?? []).flatMap((skin) => skin.joints));
    if (all.length < 3 || joints.size || json.animations) return;
    for (const one of json.nodes) if (one.children?.includes(gone)) { one.children = one.children.filter((i) => i !== gone); if (!one.children.length) delete one.children; }
    const scene = json.scenes[json.scene ?? 0];
    if (scene.nodes.length > 1) scene.nodes = scene.nodes.filter((i) => i !== gone);
  },
  换形状: (json, r) => { const node = json.nodes[r.pick(reached(json))]; if (node.mesh !== undefined && node.skin === undefined) node.mesh = r.int(json.meshes.length); },
  改名: (json, r) => { json.nodes[r.pick(reached(json))].name = r.pick([...NAMES, '新名字']); },
  重新编号: (json, r) => {
    const order = json.nodes.map((_, i) => i);
    if (r.int(2)) { const [a, b] = [r.int(order.length), r.int(order.length)]; [order[a], order[b]] = [order[b], order[a]]; } // 只对调两个
    else for (let i = order.length - 1; i > 0; i -= 1) { const k = r.int(i + 1); [order[i], order[k]] = [order[k], order[i]]; }
    permuted(json, order);
  },
};

const tally = {};
const count = (what) => { tally[what] = (tally[what] ?? 0) + 1; };

async function round(seed, { length, stacks, picks } = USUAL) {
  const r = random(seed), made = r.int(3) ? room(r) : editable(seed);
  made.json.nodes.forEach((node, i) => { node.extras = { ...node.extras, tag: `t${i}` }; });
  const { bin } = made, done = [];
  const tableOf = (json) => factsOf(json, { src: hash(JSON.stringify(json)).slice(0, 16), form: hash(formOf(json)), bin, hash });
  let json = made.json, documents = new Map(), v = 0, file = json;
  if (tableOf(json).get('model').over) return;
  const live = ledgerFor(threeDFormat), versions = [], passed = [], twin = replay(json), steps = new Map(), early = [file];
  const fed = [], externals = [], born = new Map(); // 当场记过的每一回；外面动过文件的版本号；一步（撤、重做出来的也算它）起头在第几版
  const feed = (lines) => { fed.push(lines); live.follow(lines); };
  /** 线在第几版：起头不在它以后的步都该忘了。 */
  const line = () => externals.at(-(CROSSES + 1)) ?? 0;
  const fail = (why) => assert.fail(`种子 ${seed}：${why}\n${done.join('\n')}`);
  /** 记一版：照 ops.jsonl 的样子，过一遍 JSON。 */
  const entriesOf = (was, next, at, actor, mark) => {
    const paths = [...new Set([...was.keys(), ...next.keys()])].filter((path) => JSON.stringify(was.get(path)) !== JSON.stringify(next.get(path)));
    return clone(paths.map((path) => ({ v: at, b: `b${at}`, n: paths.length, actor, ...mark, path, before: was.get(path) ?? null, after: next.get(path) ?? null })));
  };
  const record = (next, actor, mark = {}) => {
    const entries = entriesOf(documents, next, v + 1, actor, mark);
    if (!entries.length) return null;
    v += 1;
    versions.push({ v, actor, entries });
    if (actor === 'external') externals.push(v);
    born.set(`b${v}`, born.get(mark.undoes) ?? v);
    feed(entries);
    documents = next;
    return `b${v}`;
  };
  record(tableOf(json), 'external'); // 打开
  const written = (next) => { try { return put(json, next); } catch (error) { if (!error.why) throw error; return null; } };
  const changed = (next, actor, mark) => { // 人、助手的一笔
    const now = written(next);
    if (!now) return false;
    const was = documents, b = record(next, actor, mark);
    if (b === null) return false;
    const ones = [];
    let half = was;
    for (const path of next.keys()) {
      if (was.get(path) === next.get(path)) continue;
      // 料一样一样地放上去看哪几片变了：一笔里可以换好几种料的色。
      const paints = [...itemsOf(next.get(path))].filter(([item]) => item.startsWith('paint'));
      for (const data of [...paints.map(([item, value]) => () => setItem(half.get(path), item, value)), () => next.get(path)]) {
        const then = new Map(half).set(path, data());
        ones.push(...twin.did(path, half.get(path), then.get(path), put(json, half), put(json, then)));
        half = then;
      }
    }
    file = now;
    if (actor === 'person') steps.set(b, ones);
    return true;
  };
  /** 当场记的（照同样的次序另记一本，好往下走）和照记录重建的：一路退到底、再一路重做回来，每一步都一样。 */
  const walk = async (stack) => {
    const copy = ledgerFor(threeDFormat);
    for (const lines of fed) copy.follow(lines);
    const two = [copy, ledgerOf({ versions, passed, format: threeDFormat })], begun = new Map(born);
    let now = documents, at = v;
    for (const redo of [false, true]) {
      for (let n = 0; ; n += 1) {
        assert.ok(n < 100, `种子 ${seed}：退不到头`);
        assert.deepEqual(two[1].top(stack), two[0].top(stack), `种子 ${seed}：栈顶不一样`);
        const [back, again] = [await two[0].back(stack, redo, now, (one) => one), await two[1].back(stack, redo, now, (one) => one)];
        assert.deepEqual([again.step?.b, again.next, again.skipped], [back.step?.b, back.next, back.skipped], `种子 ${seed}：一路${redo ? '重做' : '退'}第 ${n + 1} 步不一样`);
        if (back.step === null) break;
        assert.ok(begun.get(back.step.b) > line(), `种子 ${seed}：该忘的步还在栈里（起头第 ${begun.get(back.step.b)} 版，线在第 ${line()} 版）`);
        const next = new Map([...now, ...back.next]);
        const entries = back.next.size && written(next) ? entriesOf(now, next, at + 1, 'person', { stack, undoes: back.step.b, ...(redo ? { redo } : {}) }) : [];
        if (entries.length) {
          at += 1;
          now = next;
          begun.set(`b${at}`, begun.get(back.step.b));
        }
        for (const one of two) one.follow(entries.length ? entries : [{ type: PASSED, actor: 'person', stack, of: back.step.b, redo, version: at }]);
      }
    }
  };
  const check = () => { const wrong = twin.wrong(file, Math.max(1, sizeOf(documents.get('model')))); if (wrong) fail(wrong); };

  for (let step = 0; step < length; step += 1) {
    const what = r.pick(picks), stack = stacks.length > 1 ? r.pick(stacks) : stacks[0];
    if (what === 'put' || what === 'agent') {
      const set = someSet(r, documents);
      let next;
      try { next = new Map([...documents, ...act({ do: 'put', set }, documents)]); } catch (error) { if (!error.code) throw error; continue; }
      done.push(`${what} ${JSON.stringify(set)}`);
      if (!changed(next, what === 'put' ? 'person' : 'agent', what === 'put' ? { stack } : {})) done.pop();
    } else if (what === 'swap') {
      const name = r.pick([...Object.keys(SCRIPTS), '放回更早的']);
      const next = clone(name === '放回更早的' ? r.pick(early) : file);
      if (name !== '放回更早的') for (let n = 1 + r.int(2), one = name; n > 0; n -= 1, one = r.pick(Object.keys(SCRIPTS))) { if (reached(next).length) SCRIPTS[one](next, r); done.push(`换文件 ${one}`); }
      else done.push(name);
      early.push(file);
      const table = tableOf(next), held = stacks.map((name) => live.top(name).undo);
      if (table.get('model').src === documents.get('model').src && JSON.stringify([...table]) === JSON.stringify([...documents])) { done.push('（没变）'); continue; }
      const before = externals.length;
      if (table.get('model').src === documents.get('model').src) changed(table, 'external', {}); // 原件没换，是改了几项
      else {
        const was = file;
        json = next;
        file = next;
        record(table, 'external');
        twin.swapped(json, was);
        count('换文件');
      }
      // 换了文件栈顶不变；起头过了线的整栈都忘了（一栈里起头越往上越晚）。
      for (const [k, name] of stacks.entries()) if (held[k] && live.top(name).undo?.id !== (born.get(held[k].id) > line() ? held[k].id : undefined)) fail(`换了文件，${name} 的栈不对`);
      if (externals.length > before && externals.length === CROSSES + 2) count('换四次以上的种子'); // 打开那一版也算一次外面动的
      for (const name of stacks) await walk(name);
    } else {
      const redo = what === 'redo', rebuilt = ledgerOf({ versions, passed, format: threeDFormat });
      assert.deepEqual(rebuilt.top(stack), live.top(stack), `种子 ${seed}`);
      const [back, again] = [await live.back(stack, redo, documents, (one) => one), await rebuilt.back(stack, redo, documents, (one) => one)];
      assert.deepEqual([again.next, again.skipped], [back.next, back.skipped], `种子 ${seed}：重建的账退出来不一样`);
      if (back.step === null) continue;
      done.push(`${what} ${back.step.say} ${JSON.stringify(back.skipped)}`);
      const next = new Map([...documents, ...back.next]), lost = back.skipped.some(({ why }) => why.startsWith('文件换过，说不准')), now = back.next.size ? written(next) : null;
      if (lost && back.next.size) fail('说不准的那一步还是动了');
      const ones = steps.get(back.step.b), was = documents;
      const b = now && record(next, 'person', { stack, undoes: back.step.b, ...(redo ? { redo } : {}) });
      if (!b) {
        const said = { type: PASSED, actor: 'person', stack, of: back.step.b, redo, version: v };
        passed.push(said);
        feed([said]);
        count(lost ? '说不准没退' : back.next.size ? '放不回没退' : '后来改过没退');
        check();
        continue;
      }
      const turned = [];
      for (const { path, item } of back.step.changes) {
        if (back.skipped.some((one) => one.item === item && one.layer === (threeDFormat.entityId(path) ?? path))) continue;
        const one = ones.find((it) => it.item === item && it.path === path) ?? fail(`退的 ${path} ${item} 不是那一步里的`);
        if (one.tags && String(one.tags) !== String(twin.topsOf(path, was.get(path)))) fail(`认错了件：${path}`);
        one.off = !one.off;
        turned.push(one);
      }
      file = now;
      steps.set(b, turned);
      count(`${redo ? '重做' : '退'}成${turned.some((one) => one.on !== json) ? '（跨过换文件）' : ''}`);
      if (externals.filter((at) => at > born.get(back.step.b)).length === CROSSES) count('跨过三次换文件退成的');
      if (back.skipped.length) count('其中退了一半的');
    }
    check();
  }
  for (const name of stacks) await walk(name);
  return done;
}

// 退错过的五个：脚本加进一件，「整个模型」自己那几片换成了别的网格，样子碰巧一样，换色退到了新来的那件上。
for (const seed of [3055, 6736, 7757, 10662, 15546]) {
  test(`整个模型自己那几片换了别的，它的换色不退（种子 ${seed}）`, async () => {
    const done = await round(seed);
    // 造的场景变了、走不到那一步了，这一条就白守着：要看得见那一项是留着没动的。
    assert.ok(done.some((line) => /^(undo|redo) /.test(line) && /"layer":"model","item":"paint[^}]*"by":"external","why":"文件换过，和当时对不上了"/.test(line)), done.join('\n'));
  });
}

// 对照自己算错过的：撤销换算出来的角度写进文件只留三位小数，和流水差着零头，下一回换文件被记成「外面挪了它」，盖住了后面的重做。
test('撤销归整出的零头不算外面挪的（种子 2570）', async () => {
  const done = await round(2570, OFTEN);
  // 造的场景变了、走不到那一步了，这一条就白守着。
  const undone = done.indexOf('undo 新名字转了个角度 []'), redone = done.indexOf('redo 新名字转了个角度 []');
  assert.ok(undone >= 0 && redone > undone && done.slice(undone, redone).some((line) => line.startsWith('换文件 ')), done.join('\n'));
});

const FREQUENT = Number(process.env.ROUNDS ?? 30);
for (let from = FROM; from < FROM + FREQUENT; from += EACH) {
  const to = Math.min(from + EACH, FROM + FREQUENT) - 1;
  test(`换得勤的，过线以后当场记的和重建的一样（种子 ${from}～${to}）`, async (t) => {
    const wrong = [], before = { ...tally };
    for (let seed = from; seed <= to; seed += 1) await round(seed, OFTEN).catch((error) => wrong.push(/种子/.test(error.message) ? error.message : `种子 ${seed}：${error.stack}`));
    assert.equal(wrong.length, 0, `${wrong.length} 颗红\n${wrong.slice(0, 3).join('\n\n')}`);
    const seen = Object.fromEntries(Object.keys(tally).map((name) => [name, tally[name] - (before[name] ?? 0)]));
    t.diagnostic(JSON.stringify(seen));
    if (to - from >= 20) assert.ok(seen['换四次以上的种子'] > 10 && seen['跨过三次换文件退成的'] > 0, '没走到过线的地方');
  });
}

for (let from = FROM; from < FROM + ROUNDS; from += EACH) {
  const to = Math.min(from + EACH, FROM + ROUNDS) - 1;
  test(`随机换文件（种子 ${from}～${to}）`, async (t) => {
    if (to === FROM + ROUNDS - 1) t.after(() => t.diagnostic(JSON.stringify(tally)));
    const wrong = [];
    for (let seed = from; seed <= to; seed += 1) await round(seed).catch((error) => wrong.push(/种子/.test(error.message) ? error.message : `种子 ${seed}：${error.stack}`));
    assert.equal(wrong.length, 0, wrong.join('\n\n'));
  });
}
