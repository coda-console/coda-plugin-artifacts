// 撤销跨过换文件（three-d/carry.mjs）：人动过、助手用脚本改了别处再存回，人撤销，自己那几项照退，脚本改的还在；
// 说不准是哪一件的不退，文件一个字节不动。图片没有这一问，外面换图照旧全清（steps.test.mjs）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { threeDFormat } from '../plugin/lib/formats/three-d.mjs';
import { readHistory } from '../plugin/lib/history.mjs';
import { ledgerOf } from '../plugin/lib/steps.mjs';
import { toHex } from '../plugin/lib/three-d/edit.mjs';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { times, worlds } from '../plugin/lib/three-d/parts.mjs';
import { builder, glb } from './fixtures/three-d/make.mjs';
import { env } from './support/three-d-env.mjs';
import { renumbered, rewritten } from './support/three-d-edit.mjs';

/** 两把一样的椅子、一张桌子，桌上一只碗。 */
function room() {
  const b = builder();
  const wood = b.material('wood'), clay = b.material('clay');
  b.json.materials[wood] = { name: 'wood', pbrMetallicRoughness: { baseColorFactor: [0.5, 0.25, 0.1, 1], roughnessFactor: 0.8 } };
  const box = (size, material, name) => b.mesh([{ ...b.shape(size, 12), material }], name);
  const seat = box([0.6, 1, 0.6], wood, 'seat');
  const [left, right] = [-2, 2].map((x) => b.node({ name: '椅子', mesh: seat, translation: [x, 0, 0] }));
  const bowl = b.node({ name: '碗', mesh: box([0.3, 0.1, 0.3], clay, 'bowl'), translation: [0.2, 0.6, 0] });
  const desk = b.node({ name: '桌子', mesh: box([2, 0.1, 1], wood, 'top'), translation: [0, 0, 3] }, [bowl]);
  b.roots(b.node({ name: '房间' }, [left, right, desk]));
  const made = b.finish();
  return { bytes: glb(made.json, made.bin), left: `parts/${left}`, right: `parts/${right}`, desk: `parts/${desk}`, bowl: `parts/${bowl}` };
}

async function page(t, bytes) {
  const e = await env(t, { 'a.glb': bytes });
  await e.open('a.glb');
  let n = 0;
  const id = e.id('a.glb');
  const ask = async (body) => {
    const src = (await e.documents('a.glb')).get('model').src;
    const answer = await (await e.ask('POST', `/files/${id}/act`, { session: 's1', writeId: `w-${(n += 1)}`, stack: 'st', src, ...body })).json();
    assert.equal(answer.error, undefined, answer.error?.message);
    return answer;
  };
  const disk = async () => {
    await e.buffer.flush(id);
    return e.disk('a.glb');
  };
  return Object.assign(e, {
    put: (set) => ask({ do: 'put', set }), undo: () => ask({ do: 'undo' }), redo: () => ask({ do: 'redo' }), now: disk,
    /** 助手的脚本：照磁盘上现在那份改描述场景的那段，存回原处。 */
    async script(change) {
      const bytes = await disk(), { json } = readGlb(bytes);
      await e.replace('a.glb', rewritten(bytes, change(json) ?? json));
    },
    async steps() {
      const { undo, redo } = await (await e.ask('GET', `/files/${id}/steps?stack=st`)).json();
      const history = await readHistory(e.state, id, threeDFormat);
      assert.deepEqual(ledgerOf({ versions: history.versions, passed: history.passed, format: threeDFormat }).top('st'), { undo, redo }, '从记录重建的和当场记的一样');
      return [undo?.say ?? null, redo?.say ?? null];
    },
  });
}
/** 磁盘上那份里，某个节点在哪、什么色。 */
const at = (bytes, path) => worlds(readGlb(bytes).json).get(Number(path.slice(6)));
const colorOf = (bytes, path) => {
  const { json } = readGlb(bytes), { primitives: [one] } = json.meshes[json.nodes[Number(path.slice(6))].mesh];
  return toHex(json.materials[one.material].pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1]);
};
const close = (a, b, what) => assert.ok(a.every((v, k) => Math.abs(v - b[k]) < 2e-5), `${what ?? ''} ${a} ≠ ${b}`);
const painted = (name, color) => (json) => {
  const mesh = json.nodes.find((one) => one.name === name).mesh;
  json.materials.push({ name: 'script', pbrMetallicRoughness: { baseColorFactor: color } });
  json.meshes[mesh].primitives[0].material = json.materials.length - 1;
};

test('人挪完，助手用脚本改了别处再存回：人撤销，挪的退了，脚本改的还在；重做又挪过去', async (t) => {
  const made = room(), e = await page(t, made.bytes);
  await e.put({ [made.left]: { 'move.1': 0.5 } });
  await e.script(painted('碗', [1, 0, 0, 1]));
  assert.deepEqual(await e.steps(), ['椅子 1 往上 50 厘米', null]);
  const moved = at(await e.now(), made.left);
  const back = await e.undo();
  assert.deepEqual([back.undone.done, back.undone.skipped], [true, []]);
  const disk = await e.now();
  close(at(disk, made.left), at(made.bytes, made.left));
  assert.equal(colorOf(disk, made.bowl), '#ff0000');
  assert.deepEqual(await e.steps(), [null, '椅子 1 往上 50 厘米']);
  await e.redo();
  close(at(await e.now(), made.left), moved);
});

test('换文件前后各有几步，一步一步退到底：挪、转、大小、换色都回到原来；换过两次也一样', async (t) => {
  const made = room(), e = await page(t, made.bytes);
  await e.put({ [made.left]: { 'move.0': 0.25, rotate: [0, 30, 0] } });
  await e.put({ [made.left]: { scale: 2 }, [made.right]: { 'paint.0.color': '#2244cc' } });
  await e.script((json) => { json.asset.generator = 'script 1'; });
  await e.put({ [made.left]: { 'move.0': 0.5, rotate: [0, 45, 0] } });
  await e.script(painted('碗', [1, 0, 0, 1]));
  await e.put({ [made.desk]: { 'move.2': 1 } });
  await e.steps();
  await e.restart();
  await e.open('a.glb');
  for (let n = 0; n < 4; n += 1) assert.deepEqual((await e.undo()).undone.skipped, [], `第 ${n + 1} 步`);
  assert.equal((await e.steps())[0], null);
  const disk = await e.now();
  for (const part of ['left', 'right', 'desk', 'bowl']) close(at(disk, made[part]), at(made.bytes, made[part]), part);
  assert.deepEqual([colorOf(disk, made.right), colorOf(disk, made.bowl)], [colorOf(made.bytes, made.right), '#ff0000']);
});

test('每个节点重新编号再存回：撤到那一步说说不准是哪一件，说得出名字，文件不动；再按一次退更早的', async (t) => {
  const made = room(), e = await page(t, made.bytes);
  await e.put({ [made.left]: { 'move.1': 0.5 } });
  await e.put({ [made.bowl]: { 'move.1': 0.5 }, [made.desk]: { 'move.1': 0.25 } });
  await e.script(renumbered);
  const before = await e.now();
  const first = await e.undo();
  assert.equal(first.undone.done, false);
  assert.deepEqual(first.undone.skipped.map(({ name, by, why }) => [name, by, why]).sort(), [['桌子 › 碗', 'external', '文件换过，说不准是哪一件'], ['桌子', 'external', '文件换过，说不准是哪一件']]);
  assert.deepEqual(await e.steps(), ['椅子 1 往上 50 厘米', null]);
  assert.equal((await e.undo()).undone.done, false);
  assert.ok((await e.now()).equals(before), '文件一个字节不动');
  assert.deepEqual(await e.steps(), [null, null]);
});

test('脚本也动了那一项的：那一项归脚本，不退，说和当时对不上了；同一步里别的项照退', async (t) => {
  const made = room(), e = await page(t, made.bytes);
  await e.put({ [made.left]: { 'paint.0.color': '#2244cc' }, [made.desk]: { 'move.1': 0.25 } });
  await e.script((json) => {
    const { mesh } = json.nodes[Number(made.left.slice(6))];
    json.materials[json.meshes[mesh].primitives[0].material].pbrMetallicRoughness.baseColorFactor = [0, 1, 0, 1];
  });
  const back = await e.undo();
  assert.deepEqual(back.undone.skipped, [{ layer: made.left.slice(6), item: 'paint.0.color', by: 'external', why: '文件换过，和当时对不上了' }]);
  const disk = await e.now();
  assert.equal(colorOf(disk, made.left), '#00ff00');
  close(at(disk, made.desk), at(made.bytes, made.desk));
});

test('没人改过、可「整个模型」那几片认不回来的换色：不说后来又改过，说和当时对不上了，文件不动', async (t) => {
  const b = builder(), wood = b.material('wood');
  b.roots(b.node({ mesh: b.mesh([{ ...b.shape([1, 1, 1], 12), material: wood }]) }));
  const made = b.finish(), e = await page(t, glb(made.json, made.bin));
  await e.put({ model: { 'paint.0.color': '#2244cc' } });
  await e.script((json) => { json.scenes[0].nodes.push(json.nodes.push({ name: '新来的', mesh: 0, translation: [3, 0, 0] }) - 1); });
  const before = await e.now(), back = await e.undo();
  assert.equal(back.undone.done, false);
  assert.deepEqual(back.undone.skipped, [{ layer: 'model', item: 'paint.0.color', by: 'external', why: '文件换过，和当时对不上了' }]);
  assert.ok((await e.now()).equals(before), '文件一个字节不动');
});

test('换文件以前助手改过那一项的：照旧说后来又改过', async (t) => {
  const made = room(), e = await page(t, made.bytes);
  await e.put({ [made.left]: { 'move.1': 0.5 } });
  const data = (await e.documents('a.glb')).get(made.left);
  await e.buffer.write(e.id('a.glb'), [{ op: 'set', path: made.left, data: { ...data, move: [0, 1, 0] } }], { actor: 'agent', session: 's2' });
  await e.script((json) => { json.asset.generator = 'script'; });
  const before = await e.now(), back = await e.undo();
  assert.deepEqual(back.undone.skipped.map(({ item, by, why }) => [item, by, why]), [['move.1', 'agent', '后来又改过']]);
  assert.ok((await e.now()).equals(before), '文件一个字节不动');
});

test('一步里有一件说不准的，整步不退', async (t) => {
  const made = room(), e = await page(t, made.bytes);
  await e.put({ [made.left]: { 'move.1': 0.5 }, [made.desk]: { 'move.1': 0.25 } });
  await e.script((json) => { // 加了一件，号就不能直接算数；桌子又换了名字
    json.nodes[Number(made.desk.slice(6))].name = '长桌';
    json.scenes[0].nodes.push(json.nodes.push({ name: '新来的', mesh: 1, translation: [0, 0, -3] }) - 1);
  });
  const before = await e.now(), back = await e.undo();
  assert.equal(back.undone.done, false);
  assert.deepEqual(back.undone.skipped.map(({ name, why }) => [name, why]), [[undefined, '同一步里有一件说不准，整步没退'], ['桌子', '文件换过，说不准是哪一件']]);
  assert.ok((await e.now()).equals(before));
});

test('脚本挪了桌子：人先前挪过的碗照样退得回，退的是碗相对桌子的那一下', async (t) => {
  const made = room(), e = await page(t, made.bytes);
  await e.put({ [made.bowl]: { 'move.0': 0.5 } });
  await e.script((json) => { json.nodes[Number(made.desk.slice(6))].translation = [5, 0, 3]; });
  assert.deepEqual((await e.undo()).undone.skipped, []);
  const wanted = times([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1], at(made.bytes, made.bowl));
  close(at(await e.now(), made.bowl), wanted);
});

test('外面把更早写出的那份放回来：原件变回去，步照样对得上', async (t) => {
  const made = room(), e = await page(t, made.bytes);
  await e.put({ [made.left]: { 'move.1': 0.5 } });
  const early = Buffer.from(await e.now());
  await e.script(painted('碗', [1, 0, 0, 1]));
  await e.replace('a.glb', early);
  assert.deepEqual((await e.undo()).undone.skipped, []);
  assert.ok((await e.now()).equals(made.bytes), '回到原件那份字节');
});

test('只有一块网格的模型：整个挪过、换过色，脚本只另存，换色和挪都退得回', async (t) => {
  const b = builder(), wood = b.material('wood');
  const only = b.node({ mesh: b.mesh([{ ...b.shape([1, 1, 1], 12), material: wood }]), translation: [1, 2, 3] });
  b.roots(only);
  const made = b.finish(), bytes = glb(made.json, made.bin), e = await page(t, bytes);
  await e.put({ model: { 'move.0': 0.5, rotate: [0, 30, 0] } });
  await e.put({ model: { 'paint.0.color': '#2244cc' } });
  await e.script((json) => { json.asset.generator = 'script'; });
  assert.deepEqual((await e.undo()).undone.skipped, []);
  assert.equal(colorOf(await e.now(), `parts/${only}`), colorOf(bytes, `parts/${only}`));
  assert.deepEqual((await e.undo()).undone.skipped, []);
  close(at(await e.now(), `parts/${only}`), at(bytes, `parts/${only}`));
});

/** 脚本只另存一遍（换了原件，别处一样不改）。 */
const resave = (n) => (json) => { json.asset.generator = `script ${n}`; };

test('账只记到倒数第四次换文件：换三次最早那一步还在，第四次换了它就不在栈里，文件不动；一步最多跨过三次', async (t) => {
  const made = room(), e = await page(t, made.bytes);
  await e.put({ [made.left]: { 'move.1': 0.5 } });
  await e.script(resave(1));
  await e.put({ [made.desk]: { 'move.2': 1 } });
  await e.script(resave(2));
  await e.script(resave(3));
  await e.undo();
  assert.deepEqual(await e.steps(), ['椅子 1 往上 50 厘米', '桌子往前 1 米'], '跨过三次的还在');
  await e.redo();
  await e.script(resave(4));
  assert.deepEqual((await e.undo()).undone.skipped, []);
  assert.deepEqual(await e.steps(), [null, '桌子往前 1 米'], '最早那一步忘掉了');
  const before = await e.now();
  assert.deepEqual((await e.undo()).undone, { say: null, done: false, skipped: [] });
  assert.ok((await e.now()).equals(before), '文件一个字节不动');
  // 退掉的那一步是线以后退的，可它退的是线以前的事：那件事忘了，重做也跟着没了。
  await e.script(resave(5));
  assert.deepEqual(await e.steps(), [null, null]);
  await e.restart();
  await e.open('a.glb');
  assert.deepEqual(await e.steps(), [null, null]);
});

test('照记录重建时线以前的批不认件：换过六次、每回之间人都改过，也只认三遍', async (t) => {
  const made = room(), e = await page(t, made.bytes);
  for (let n = 1; n <= 6; n += 1) {
    await e.put({ [made.left]: { 'move.1': n / 10 } });
    await e.script(resave(n));
  }
  const history = await readHistory(e.state, e.id('a.glb'), threeDFormat);
  let read = 0;
  const counted = { ...threeDFormat, carry: (...two) => { read += 1; return threeDFormat.carry(...two); } };
  const rebuilt = ledgerOf({ versions: history.versions, passed: history.passed, format: counted });
  assert.equal(read, 3);
  assert.equal(rebuilt.top('st').undo.say, (await e.steps())[0]);
});
