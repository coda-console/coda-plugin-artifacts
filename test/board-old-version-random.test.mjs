// 随机地看旧版本、来回翻、恢复一样或整版、撤销重做，助手同时在改：每一步画面都是点的那一版，最后文件和笨办法算的一样。
// 笨办法：另记一份「编号 → 文档」，谁写了什么就照着改；每一版之后整份抄一份存着，恢复就是从那一份里拿。种子是固定的。
import assert from 'node:assert/strict';
import test from 'node:test';
import { looking, oldVersionPage, shown } from './support/old-version-page.mjs';
import { random } from './support/random.mjs';

const card = (x, y, more = {}) => ({ type: 'shape', kind: 'rounded', x, y, w: 200, h: 120, color: 'blue', text: '', ...more });
const START = { a: card(0, 0), b: card(240, 0), c: card(480, 0), d: { type: 'note', x: 0, y: 300, w: 180, h: 160, color: 'yellow', text: '便签', tilt: 0 }, l: { type: 'arrow', from: 'a', to: 'b' } };
const same = (one, other) => JSON.stringify(one, Object.keys({ ...one, ...other }).sort()) === JSON.stringify(other, Object.keys({ ...one, ...other }).sort());
const plain = (elements) => Object.fromEntries(Object.entries(elements).sort(([one], [other]) => (one < other ? -1 : 1)).map(([id, { id: _, ...data }]) => [id, data.locked === false ? (({ locked, ...rest }) => rest)(data) : data]));

async function round(t, seed, count) {
  const rng = random(seed);
  const w = await oldVersionPage(t, START);
  const versions = new Map(); // 版本号 → 那时的整份
  let model = structuredClone(await w.file());
  const keep = async () => versions.set(await w.head(), structuredClone(model));
  await keep();
  const first = await w.head();
  let steps = []; // 自己改过的：{ id, field, was, is }
  let undone = [];
  let next = 0;
  const log = [];
  const said = (what) => (count[what.split(' ')[0]] = (count[what.split(' ')[0]] ?? 0) + 1, log.push(what));

  const write = async () => {
    const id = rng.pick(['a', 'b', 'c', 'd']);
    const roll = rng.next();
    let one;
    if (roll < 0.2) {
      const name = `n${(next += 1)}`;
      one = { op: 'set', id: name, data: card(rng.int(9) * 50, 600) };
    } else if (!(id in model)) one = { op: 'set', id, data: structuredClone(START[id]) };
    else if (model[id].locked) one = { op: 'update', id, patch: { locked: false } }; // 锁着的，先解锁才写得进
    else if (roll < 0.4) one = { op: 'delete', id };
    else if (roll < 0.5) one = { op: 'update', id, patch: { locked: true } };
    else one = { op: 'update', id, patch: { text: `助手${(next += 1)}`, ...(rng.next() < 0.3 ? { x: rng.int(9) * 50 } : {}) } };
    const by = rng.next() < 0.8 ? 'agent' : 'other';
    said(`${by} ${one.op} ${one.id}`);
    await w[by](one);
    // 删了一头，箭头也跟着没了或改了：照文件里的记，别的只认自己写的。
    const file = await w.file();
    if (one.op === 'delete') delete model[one.id];
    else if (one.op === 'set') model[one.id] = one.data;
    else {
      model[one.id] = { ...model[one.id], ...one.patch };
      if (!model[one.id].locked) delete model[one.id].locked;
    }
    if ('l' in file) model.l = file.l;
    else delete model.l;
    assert.deepEqual(plain(file), plain(model), '文件和照着改的一样');
    await keep();
  };
  /** 恢复：锁着的不动，别的照那一版。 */
  const bringBack = (old, ids) => {
    for (const id of ids ?? new Set([...Object.keys(old), ...Object.keys(model)])) {
      if (model[id]?.locked) continue;
      if (id in old) model[id] = structuredClone(old[id]);
      else delete model[id];
    }
  };
  const check = () => {
    const { viewing, content, loading, differences } = w.state();
    if (!viewing) {
      assert.equal(looking.lookingBack(), false);
      assert.deepEqual(plain(w.screen()), plain(w.here()));
      return;
    }
    assert.deepEqual([looking.lookingBack(), loading], [true, false]);
    const old = versions.get(viewing.n);
    assert.deepEqual(plain(w.screen()), plain(old), `画面是版本 ${viewing.n}`);
    assert.deepEqual(Object.keys(plain(Object.fromEntries(content.board.content.elements.map((one) => [one.id, one])))), Object.keys(plain(old)));
    const now = w.here();
    const wanted = [...new Set([...Object.keys(old), ...Object.keys(now)])].flatMap((id) => (!(id in now) ? [`${id} gone`] : !(id in old) ? [`${id} added`] : same(old[id], now[id]) ? [] : [`${id} changed`]));
    assert.deepEqual(differences.map(({ id, how }) => `${id} ${how}`).sort(), wanted.sort());
    assert.ok(looking.useLookingBack.getState().picked.every((id) => shown.useShownBoard.getState().byId.has(id)));
  };

  try {
    for (let step = 0; step < 24; step += 1) {
      const { viewing, versions: listed } = w.state();
      const roll = rng.next();
      if (roll < 0.25) await write();
      else if (roll < 0.45) {
        const n = rng.pick([...versions.keys()].filter((one) => one >= first));
        said(`看 ${n}`);
        await w.versions.show(n);
      } else if (roll < 0.52) {
        // 不翻到造白板之前的示例去。
        if ((viewing ? listed.find(({ n }) => n < viewing.n) : listed[1])?.n >= first) await (said('older'), w.versions.older());
      }
      else if (roll < 0.58) await (said('newer'), w.versions.newer());
      else if (roll < 0.62) said('现在'), w.versions.now();
      else if (viewing) {
        // 看着时先随便试着改：什么也不该发生。
        w.edit('a', { x: -999 });
        w.undo();
        const old = versions.get(viewing.n);
        const seen = listed[0].n;
        // 一半的时候，助手刚好在点之前又改了一处，列表还没来得及重读。
        const raced = rng.next() < 0.3;
        if (raced) await write();
        const ids = rng.next() < 0.6 ? [rng.pick(Object.keys(old))] : null;
        looking.pickOld(ids ?? []);
        const before = await w.head();
        const done = ids ? await w.versions.restorePart(ids) : await w.versions.restore();
        const after = await w.head();
        said(`${ids ? '恢复一样' : '整版恢复'} ${ids ?? ''} ← ${viewing.n}：${done ? '成' : w.said.at(-1).description}`);
        if (done) {
          assert.ok([...versions.keys()].every((n) => n <= seen || n <= before));
          if (raced) assert.equal(w.state().versions.some(({ n, who }) => n > seen && n <= before && who !== '你'), false, '盖掉了没看到的');
          bringBack(old, ids);
          if (after !== before) await keep();
        } else {
          assert.equal(after, before, '没做成就一个字也没写');
          count.没写 = (count.没写 ?? 0) + 1;
        }
        // 箭头恢复时可能缺一头：照文件里的记。
        const file = await w.file();
        assert.deepEqual(plain(file), plain(model), `恢复之后：${log.at(-1)}`);
      } else if (rng.next() < 0.6 || steps.length + undone.length === 0) {
        const id = rng.pick(['a', 'b', 'c']);
        if (!(id in model) || !(id in w.here())) continue;
        const is = 1000 + (next += 1);
        said(`自己改 ${id}`);
        const was = model[id].x;
        assert.equal(w.edit(id, { x: is }, { coalesce: `s${next}` }), true);
        model[id] = { ...model[id], x: is };
        steps.push({ id, was, is });
        undone = [];
        await w.quiet();
        await keep();
      } else {
        const back = undone.length === 0 || (steps.length > 0 && rng.next() < 0.7);
        const one = (back ? steps : undone).pop();
        (back ? undone : steps).push(one);
        said(back ? '撤销' : '重做');
        const before = await w.head();
        w[back ? 'undo' : 'redo']();
        // 撤销一步挪动：那一样还在，就放回挪之前的地方。
        if (one.id in model) model[one.id] = { ...model[one.id], x: back ? one.was : one.is };
        await w.quiet();
        if ((await w.head()) !== before) await keep();
      }
      await w.quiet();
      assert.deepEqual(plain(await w.file()), plain(model), log.at(-1));
      check();
    }
  } catch (error) {
    error.message = `种子 ${seed}：${log.join('；')}\n${error.message}`;
    throw new Error(error.message, { cause: error });
  }
}

test('随机：看、翻、恢复一样、整版恢复、撤销重做，助手同时在改', { timeout: 180_000 }, async (t) => {
  const [from, to] = (process.env.OLD_VERSION_SEEDS ?? '1-24').split('-').map(Number);
  const count = {};
  for (let seed = from; seed <= to; seed += 1) await t.test(`种子 ${seed}`, (one) => round(one, seed, count));
  t.diagnostic(JSON.stringify(count));
  for (const what of ['看', 'older', 'newer', '恢复一样', '整版恢复', '撤销', '重做', '没写']) assert.ok(count[what] > 0 || to - from < 20, `没走到：${what}`);
});
