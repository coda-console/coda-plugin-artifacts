// 随机第 4 条：中间随便换文件（只另存、改别处、挪某一件、加一件、拿走一件、换形状、改名、重新编号、放回更早写出的那份），
// 退成了的那一件没认错、数没错；退不成的文件一个字节不变；照记录重建的账和当场记的，每一步都一样。
// 对照是另一本流水（support/three-d-replay.mjs），照节点身上的记号认，不借 carry.mjs。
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

async function round(seed) {
  const r = random(seed), made = r.int(3) ? room(r) : editable(seed);
  made.json.nodes.forEach((node, i) => { node.extras = { ...node.extras, tag: `t${i}` }; });
  const { bin } = made, done = [];
  const tableOf = (json) => factsOf(json, { src: hash(JSON.stringify(json)).slice(0, 16), form: hash(formOf(json)), bin, hash });
  let json = made.json, documents = new Map(), v = 0, file = json;
  if (tableOf(json).get('model').over) return;
  const live = ledgerFor(threeDFormat), versions = [], passed = [], twin = replay(json), steps = new Map(), early = [file];
  const fail = (why) => assert.fail(`种子 ${seed}：${why}\n${done.join('\n')}`);
  /** 记一版：照 ops.jsonl 的样子，过一遍 JSON。 */
  const record = (next, actor, mark = {}) => {
    const paths = [...new Set([...documents.keys(), ...next.keys()])].filter((path) => JSON.stringify(documents.get(path)) !== JSON.stringify(next.get(path)));
    if (!paths.length) return null;
    v += 1;
    const entries = clone(paths.map((path) => ({ v, b: `b${v}`, n: paths.length, actor, ...mark, path, before: documents.get(path) ?? null, after: next.get(path) ?? null })));
    versions.push({ v, actor, entries });
    live.follow(entries);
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
  const check = () => { const wrong = twin.wrong(file, Math.max(1, sizeOf(documents.get('model')))); if (wrong) fail(wrong); };

  for (let step = 0; step < STEPS; step += 1) {
    const what = r.pick(['put', 'put', 'put', 'agent', 'swap', 'swap', 'undo', 'undo', 'undo', 'redo']);
    if (what === 'put' || what === 'agent') {
      const set = someSet(r, documents);
      let next;
      try { next = new Map([...documents, ...act({ do: 'put', set }, documents)]); } catch (error) { if (!error.code) throw error; continue; }
      done.push(`${what} ${JSON.stringify(set)}`);
      if (!changed(next, what === 'put' ? 'person' : 'agent', what === 'put' ? { stack: 'st' } : {})) done.pop();
    } else if (what === 'swap') {
      const name = r.pick([...Object.keys(SCRIPTS), '放回更早的']);
      const next = clone(name === '放回更早的' ? r.pick(early) : file);
      if (name !== '放回更早的') for (let n = 1 + r.int(2), one = name; n > 0; n -= 1, one = r.pick(Object.keys(SCRIPTS))) { if (reached(next).length) SCRIPTS[one](next, r); done.push(`换文件 ${one}`); }
      else done.push(name);
      early.push(file);
      const table = tableOf(next), held = live.top('st').undo;
      if (table.get('model').src === documents.get('model').src && JSON.stringify([...table]) === JSON.stringify([...documents])) { done.push('（没变）'); continue; }
      if (table.get('model').src === documents.get('model').src) { changed(table, 'external', {}); check(); continue; } // 原件没换，是改了几项
      json = next;
      file = next;
      record(table, 'external');
      twin.swapped(json);
      if (held && live.top('st').undo?.id !== held.id) fail('换了文件，栈变了');
      count('换文件');
    } else {
      const redo = what === 'redo', rebuilt = ledgerOf({ versions, passed, format: threeDFormat });
      assert.deepEqual(rebuilt.top('st'), live.top('st'), `种子 ${seed}`);
      const [back, again] = [await live.back('st', redo, documents, (one) => one), await rebuilt.back('st', redo, documents, (one) => one)];
      assert.deepEqual([again.next, again.skipped], [back.next, back.skipped], `种子 ${seed}：重建的账退出来不一样`);
      if (back.step === null) continue;
      done.push(`${what} ${back.step.say} ${JSON.stringify(back.skipped)}`);
      const next = new Map([...documents, ...back.next]), lost = back.skipped.some(({ why }) => why.startsWith('文件换过，说不准')), now = back.next.size ? written(next) : null;
      if (lost && back.next.size) fail('说不准的那一步还是动了');
      const ones = steps.get(back.step.b), was = documents;
      const b = now && record(next, 'person', { stack: 'st', undoes: back.step.b, ...(redo ? { redo } : {}) });
      if (!b) {
        const line = { type: PASSED, actor: 'person', stack: 'st', of: back.step.b, redo, version: v };
        passed.push(line);
        live.follow([line]);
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
      if (back.skipped.length) count('其中退了一半的');
    }
    check();
  }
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

for (let from = FROM; from < FROM + ROUNDS; from += EACH) {
  const to = Math.min(from + EACH, FROM + ROUNDS) - 1;
  test(`随机换文件（种子 ${from}～${to}）`, async (t) => {
    if (to === FROM + ROUNDS - 1) t.after(() => t.diagnostic(JSON.stringify(tally)));
    const wrong = [];
    for (let seed = from; seed <= to; seed += 1) await round(seed).catch((error) => wrong.push(/种子/.test(error.message) ? error.message : `种子 ${seed}：${error.stack}`));
    assert.equal(wrong.length, 0, wrong.join('\n\n'));
  });
}
