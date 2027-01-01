// 写进用户的 `.glb`：页面的动作（/act）收下、对过账，照原件放一遍写回去。收不得的一笔，文件和版本都不动。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { threeDFormatOn } from '../plugin/lib/formats/three-d.mjs';
import { factsOf, put } from '../plugin/lib/three-d/edit.mjs';
import { formOf } from '../plugin/lib/three-d/parts.mjs';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { builder, glb } from './fixtures/three-d/make.mjs';
import { env } from './support/three-d-env.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** 两把共用木料的椅子、一张桌子，摆开。 */
function room() {
  const b = builder();
  const paint = (name, color) => {
    const i = b.material(name);
    b.json.materials[i] = { name, pbrMetallicRoughness: { baseColorFactor: color, roughnessFactor: 0.8 } };
    return i;
  };
  const wood = paint('wood', [0.5, 0.25, 0.1, 1]), cloth = paint('cloth', [0.1, 0.2, 0.7, 1]);
  const seat = b.mesh([{ ...b.shape([0.6, 1, 0.6], 12), material: wood }, { ...b.shape([0.5, 0.2, 0.5], 4), material: cloth }], 'seat');
  const left = b.node({ name: 'left', mesh: seat, translation: [-2.5, 0, 0] });
  const right = b.node({ name: 'right', mesh: seat, translation: [2.5, 0, 0] });
  const desk = b.node({ name: 'desk', mesh: b.mesh([{ ...b.shape([2, 0.5, 1], 12), material: wood }]) });
  const house = b.node({ name: 'room' }, [desk, left, right]);
  b.roots(house);
  const made = b.finish();
  return { bytes: glb(made.json, made.bin), left: `parts/${left}`, right: `parts/${right}`, desk: `parts/${desk}` };
}

/** 页面那一头：打开、交动作。`act` 回 { ok, code, message, body }。 */
async function page(t, bytes, options) {
  const e = await env(t, { 'a.glb': bytes }, options);
  await e.open('a.glb');
  let n = 0;
  const model = async () => (await e.documents('a.glb')).get('model');
  return Object.assign(e, {
    async act(action, { src } = {}) {
      const res = await e.ask('POST', `/files/${e.id('a.glb')}/act`, { session: 's1', writeId: `w-${(n += 1)}`, stack: 'st', src: src ?? (await model()).src, ...action });
      const body = await res.json();
      return { ok: res.status === 200 && !body.error, code: body.error?.code, message: body.error?.message, body };
    },
    async written() {
      await e.buffer.flush(e.id('a.glb'));
      return e.disk('a.glb');
    },
    async now() {
      const { version, saved, problem } = await e.buffer.snapshot(e.id('a.glb'));
      return { version, saved, code: problem?.code ?? null, mtime: (await stat(join(e.checkout, 'a.glb'), { bigint: true })).mtimeNs };
    },
  });
}
const setting = (set) => ({ do: 'put', set });
const factsIn = (bytes) => {
  const { json, bin } = readGlb(bytes);
  return factsOf(json, { src: sha(bytes), form: sha(formOf(json)), bin, hash: sha });
};
const binOf = (bytes) => Buffer.from(readGlb(bytes).bin);

test('页面交一笔：文件变了，顶点数据一字不动，记着改的几项；外面换过以后照旧的那份交的不做', async (t) => {
  const made = room();
  const e = await page(t, made.bytes);
  const src = (await e.documents('a.glb')).get('model').src;
  const done = await e.act(setting({ [made.left]: { 'move.1': 0.5 } }));
  assert.ok(done.ok, done.message);
  const disk = await e.written();
  assert.ok(!disk.equals(made.bytes), '文件变了');
  assert.ok(binOf(disk).equals(binOf(made.bytes)), '数据块');
  assert.ok(Math.abs(factsIn(disk).get(made.left).box.center[1] - factsIn(made.bytes).get(made.left).box.center[1] - 0.5) < 1e-6);
  assert.deepEqual(factsIn(disk).get(made.right).box, factsIn(made.bytes).get(made.right).box);
  const documents = await e.documents('a.glb');
  assert.deepEqual([documents.get(made.left).move, documents.get('model').src], [[0, 0.5, 0], src]);
  assert.deepEqual(await e.now(), { version: 2, saved: true, code: null, mtime: (await e.now()).mtime });

  const other = room().bytes;
  const swapped = Buffer.from(other);
  swapped.write('ROOM', swapped.indexOf('"room"') + 1);
  await e.replace('a.glb', swapped);
  const before = await e.now();
  const late = await e.act(setting({ [made.left]: { 'move.1': 1 } }), { src });
  assert.deepEqual([late.code, late.message], ['stale', '模型在外面换过，这一步没做']);
  assert.ok((await e.disk('a.glb')).equals(swapped));
  assert.deepEqual(await e.now(), before);
});

test('挪了、换了色再改回去：文件和原件逐字节一样', async (t) => {
  const made = room();
  const e = await page(t, made.bytes);
  assert.ok((await e.act(setting({ [made.left]: { 'move.0': 1, 'paint.0.color': '#22aa44' }, model: { scale: 2 } }))).ok);
  assert.ok(!(await e.written()).equals(made.bytes));
  assert.ok((await e.act(setting({ [made.left]: { 'move.0': 0, 'paint.0.color': null }, model: { scale: 1 } }))).ok);
  assert.ok((await e.written()).equals(made.bytes));
});

test('关掉重开：改的还在，认的还是原件的，接着能改', async (t) => {
  const made = room();
  const e = await page(t, made.bytes);
  const src = (await e.documents('a.glb')).get('model').src;
  assert.ok((await e.act(setting({ [made.left]: { 'move.1': 0.5 } }))).ok);
  const once = await e.written();
  await e.restart();
  await e.open('a.glb');
  assert.deepEqual([(await e.documents('a.glb')).get(made.left).move, (await e.documents('a.glb')).get('model').src], [[0, 0.5, 0], src]);
  assert.equal((await e.now()).version, 2);
  assert.ok((await e.disk('a.glb')).equals(once));
  const more = await e.act(setting({ [made.right]: { rotate: [0, 90, 0] } }));
  assert.ok(more.ok, more.message);
  const disk = await e.written();
  assert.ok(Math.abs(factsIn(disk).get(made.left).box.center[1] - factsIn(made.bytes).get(made.left).box.center[1] - 0.5) < 1e-6, '上一笔还在');
});

test('恢复到旧版本走同一个口：文件回到那一版，一个字节不差', async (t) => {
  const made = room();
  const e = await page(t, made.bytes);
  assert.ok((await e.act(setting({ [made.left]: { 'move.1': 0.5 } }))).ok);
  const once = await e.written();
  assert.ok((await e.act(setting({ [made.right]: { 'paint.0.color': '#336699' } }))).ok);
  assert.ok(!(await e.written()).equals(once));
  await e.call('read', { file: 'a.glb' });
  assert.equal((await e.call('restore', { file: 'a.glb', version: 2, current: 3 })).version, 4);
  assert.ok((await e.written()).equals(once));
  await e.call('restore', { file: 'a.glb', version: 1, current: 4 });
  assert.ok((await e.written()).equals(made.bytes));
});

test('认的那半改一个数：不收，版本不多、文件没动过，说得出是哪一件', async (t) => {
  const made = room();
  const e = await page(t, made.bytes);
  const data = (await e.documents('a.glb')).get(made.right);
  const before = await e.now();
  const wrong = { ...data, box: { ...data.box, center: [data.box.center[0] + 1, ...data.box.center.slice(1)] } };
  await assert.rejects(e.buffer.write(e.id('a.glb'), [{ op: 'set', path: made.right, data: wrong }], { actor: 'person', session: 's1' }), (error) => error.code === 'invalid' && /放不回文件/.test(error.message) && error.message.includes('right'));
  assert.deepEqual(await e.now(), before);
  assert.ok((await e.disk('a.glb')).equals(made.bytes));
});

test('原件库里那份没了：不写，版本不多', async (t) => {
  const made = room();
  const e = await page(t, made.bytes);
  assert.ok((await e.act(setting({ [made.left]: { 'move.1': 0.5 } }))).ok);
  const once = await e.written();
  await unlink(join(e.state, 'files', e.id('a.glb'), 'matter', sha(made.bytes)));
  const before = await e.now();
  const again = await e.act(setting({ [made.left]: { 'move.1': 1 } }));
  assert.equal(again.code, 'missing_pieces', again.message);
  assert.deepEqual(await e.now(), before);
  assert.ok((await e.disk('a.glb')).equals(once));
});

test('放回去改错一个数的假货：这一笔不收，文件的修改时间不变', async (t) => {
  const made = room();
  const placing = (json, table) => {
    const out = put(json, table);
    const node = out.nodes.find((one) => one.name === 'desk');
    if (JSON.stringify(out) !== JSON.stringify(json)) node.translation = [0, 0.01, 0];
    return out;
  };
  const e = await page(t, made.bytes, { format: threeDFormatOn(undefined, { placing }) });
  const before = await e.now();
  const answer = await e.act(setting({ [made.left]: { 'move.1': 0.5 } }));
  assert.equal(answer.code, 'invalid', answer.message);
  assert.match(answer.message, /放不回文件.*desk/);
  assert.deepEqual(await e.now(), before);
  assert.ok((await e.written()).equals(made.bytes));
});

test('认不得的动作、项、件、数：一句话回掉，什么都不变', async (t) => {
  const made = room();
  const e = await page(t, made.bytes);
  const before = await e.now();
  for (const [action, code] of [
    [{ do: 'paint' }, 'invalid'],
    [setting({}), 'invalid'],
    [setting({ 'parts/999': { 'move.1': 1 } }), 'missing_document'],
    [setting({ [made.left]: { tris: 3 } }), 'invalid'],
    [setting({ [made.left]: { 'move.1': 'up' } }), 'invalid'],
    [setting({ [made.left]: { scale: 0 } }), 'invalid'],
    [setting({ [made.left]: { 'paint.7.color': '#000000' } }), 'invalid'],
    [setting({ [made.left]: { 'paint.0.color': 3 } }), 'invalid'],
    [setting({ [made.left]: { rotate: [1, 2] } }), 'invalid'],
  ]) {
    const answer = await e.act(action);
    assert.equal(answer.code, code, `${JSON.stringify(action)} → ${answer.message}`);
  }
  assert.deepEqual(await e.now(), before);
});

test('件数超过上限的照旧只能看', async (t) => {
  const b = builder();
  const mesh = b.mesh([b.shape([1, 1, 1], 2)]);
  b.roots(b.node({ name: 'room' }, Array.from({ length: 2001 }, (_, n) => b.node({ name: `p${n}`, mesh, translation: [n, 0, 0] }))));
  const made = b.finish();
  const bytes = glb(made.json, made.bin);
  const e = await page(t, bytes);
  const answer = await e.act(setting({ model: { scale: 2 } }));
  assert.deepEqual([answer.code, answer.message], ['read_only', '超过 2,000 件，只能看和说']);
  assert.ok((await e.written()).equals(bytes));
});
