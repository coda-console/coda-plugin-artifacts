// 认的那半照原件重认过的几份：不管下一版是谁写的都一起记下，从记录拼出来的版本不新老混着；磁盘上已经是改过的那份也照原件重认。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { threeDFormat } from '../plugin/lib/formats/three-d.mjs';
import { RULES } from '../plugin/lib/three-d/edit.mjs';
import { formOf, tableOf } from '../plugin/lib/three-d/parts.mjs';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { builder, glb } from './fixtures/three-d/make.mjs';
import { env } from './support/three-d-env.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

function room(names = ['left', 'right']) {
  const b = builder();
  const i = b.material('wood');
  b.json.materials[i] = { name: 'wood', pbrMetallicRoughness: { baseColorFactor: [0.5, 0.25, 0.1, 1] } };
  const seat = b.mesh([{ ...b.shape([0.6, 1, 0.6], 12), material: i }], 'seat');
  const parts = names.map((name, n) => b.node({ name, mesh: seat, translation: [n * 5, 0, 0] }));
  b.roots(b.node({ name: 'room' }, parts));
  const made = b.finish();
  return { bytes: glb(made.json, made.bin), left: `parts/${parts[0]}`, right: `parts/${parts[1]}` };
}

/** 第一、二段那时打开记下的样子：零件表里没有「认的」另记的几样，也写不了。 */
function oldParse(bytes) {
  const { json, bin } = readGlb(bytes);
  return { documents: tableOf(json, { src: sha(bytes), form: sha(formOf(json)), bin, hash: sha }), viewOnly: { message: '只能看', saveAs: false } };
}

/** 先照老样子打开过（还说过两条话），再换成现在的模块打开。 */
async function upgraded(t, made) {
  const format = { ...threeDFormat, parse: oldParse, refresh: undefined };
  const e = await env(t, { 'a.glb': made.bytes }, { format });
  await e.open('a.glb');
  assert.equal((await e.documents('a.glb')).get(made.left).looks, undefined);
  await e.buffer.close();
  Object.assign(format, { parse: threeDFormat.parse, refresh: threeDFormat.refresh });
  await e.restart();
  await e.open('a.glb');
  let n = 0;
  const move = async (path, value) => {
    const src = (await e.documents('a.glb')).get('model').src;
    const body = await (await e.ask('POST', `/files/${e.id('a.glb')}/act`, { session: 's1', writeId: `w-${(n += 1)}`, stack: 'st', src, do: 'put', set: { [path]: { 'move.1': value } } })).json();
    await e.buffer.flush(e.id('a.glb'));
    return body.error?.message;
  };
  const whole = async (v) => {
    const documents = await e.at('a.glb', v);
    return { rules: documents.get('model').rules ?? 1, looks: [...documents].filter(([path]) => path !== 'model').every(([, data]) => Array.isArray(data.looks)) };
  };
  return Object.assign(e, { move, whole });
}

test('升上来挪一件：记下的这一版整张都是现在认的，旧的那一版照旧', async (t) => {
  const made = room();
  const e = await upgraded(t, made);
  assert.equal(await e.move(made.left, 0.5), undefined);
  assert.deepEqual(await e.whole(2), { rules: RULES, looks: true });
  assert.deepEqual(await e.whole(1), { rules: 1, looks: false });
});

test('升上来以后外面换走又换回来：还是整张现在认的，接着能改', async (t) => {
  const made = room();
  const e = await upgraded(t, made);
  await e.replace('a.glb', room(['one', 'two']).bytes);
  await e.replace('a.glb', made.bytes);
  assert.deepEqual(await e.whole(3), { rules: RULES, looks: true });
  assert.equal(await e.move(made.left, 0.5), undefined);
});

test('升上来以后恢复到老样子那一版：收得下，文件和原件一字不差', async (t) => {
  const made = room();
  const e = await upgraded(t, made);
  assert.equal(await e.move(made.left, 0.5), undefined);
  await e.call('read', { file: 'a.glb' });
  await e.call('restore', { file: 'a.glb', version: 1, current: 2 });
  await e.buffer.flush(e.id('a.glb'));
  assert.ok((await e.disk('a.glb')).equals(made.bytes));
  assert.deepEqual(await e.whole(3), { rules: RULES, looks: true });
  assert.equal(await e.move(made.right, 0.5), undefined);
});

test('磁盘上已经是改过的那份，记录里的认法是从前的：照原件重认，接着能改', async (t) => {
  const made = room();
  const e = await env(t, { 'a.glb': made.bytes });
  await e.open('a.glb');
  const act = async (set) => (await (await e.ask('POST', `/files/${e.id('a.glb')}/act`, { session: 's1', writeId: `w-${sha(JSON.stringify(set)).slice(0, 8)}`, stack: 'st', src: sha(made.bytes), do: 'put', set })).json()).error?.message;
  assert.equal(await act({ [made.left]: { 'move.1': 0.5 } }), undefined);
  await e.buffer.flush(e.id('a.glb'));
  await e.buffer.close();
  const log = join(e.state, 'files', e.id('a.glb'), 'ops.jsonl');
  const text = await readFile(log, 'utf8');
  assert.ok(text.includes(`,"rules":${RULES}`));
  await writeFile(log, text.replaceAll(`,"rules":${RULES}`, ''));
  await e.restart();
  await e.open('a.glb');
  assert.equal((await e.documents('a.glb')).get('model').rules, RULES);
  assert.equal(await act({ [made.right]: { 'move.1': 0.5 } }), undefined);
});

test('升上来以后挪一件：批注说在挪了的那件上的答改过，说在另一件上的没有；说在整个模型一点上的也答改过', async (t) => {
  const made = room();
  const format = { ...threeDFormat, parse: oldParse, refresh: undefined };
  const e = await env(t, { 'a.glb': made.bytes }, { format });
  await e.open('a.glb');
  const src = sha(made.bytes).slice(0, 16);
  const ids = [];
  for (const part of [made.left, made.right, 'model']) {
    const location = { part, src, ...(part === 'model' ? { point: [0, 0.5, 0] } : {}) };
    const { id } = await e.comments.create(e.id('a.glb'), { anchor: '', label: part, text: '看看', location });
    assert.equal((await e.ask('POST', `/files/${e.id('a.glb')}/queue/add`, { session: 's1', threads: [id] })).status, 200);
    ids.push(id);
  }
  assert.equal((await e.ask('POST', `/files/${e.id('a.glb')}/queue/handout`, { session: 's1' })).status, 200);
  await e.buffer.close();
  Object.assign(format, { parse: threeDFormat.parse, refresh: threeDFormat.refresh });
  await e.restart();
  await e.open('a.glb');
  const body = await (await e.ask('POST', `/files/${e.id('a.glb')}/act`, { session: 's1', writeId: 'w', stack: 'st', src: sha(made.bytes), do: 'put', set: { [made.left]: { 'move.1': 0.5 } } })).json();
  assert.equal(body.error, undefined);
  const changed = [];
  for (const id of ids) {
    const answer = await e.call('threads', { file: 'a.glb', thread: id });
    changed.push(answer.anchorNotice?.changed.map(({ path }) => path) ?? []);
  }
  // 说着一件的看整份：改过的记在 model 名下。另一件上的那条没被重认的那几行带成改过。
  assert.deepEqual(changed, [['model'], [], ['model']]);
  // 记着的位置也跟了这一步：整个模型那一点，底下有件挪了，标成推的；右边那件上的原样。
  const stored = JSON.parse(await readFile(join(e.state, 'files', e.id('a.glb'), 'comments.json'), 'utf8')).threads;
  assert.deepEqual(ids.map((id) => stored.find((one) => one.id === id).location.sure), [undefined, undefined, 'likely']);
});
