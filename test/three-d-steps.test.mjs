// 三维的撤销和重做：人只退自己的那几项，一步说得出是什么；外面换了文件，认得准的那几步还能退；关掉重开还是那几步。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { threeDFormat } from '../plugin/lib/formats/three-d.mjs';
import { editsByPath, RULES, sizeOf, tidy } from '../plugin/lib/three-d/edit.mjs';
import { formOf, tableOf, worlds } from '../plugin/lib/three-d/parts.mjs';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { builder, glb, random } from './fixtures/three-d/make.mjs';
import { rewritten } from './support/three-d-edit.mjs';
import { env } from './support/three-d-env.mjs';

function room(names = ['座面', '靠背', '腿'], unit = 1) {
  const b = builder();
  const wood = b.material('wood');
  b.json.materials[wood] = { name: 'wood', pbrMetallicRoughness: { baseColorFactor: [0.5, 0.25, 0.1, 1], roughnessFactor: 0.8 } };
  const parts = names.map((name, n) => b.node({ name, mesh: b.mesh([{ ...b.shape([0.6, 0.2, 0.6].map((v) => v * unit), 8), material: wood }], name), translation: [n * 2 * unit, 0, 0] }));
  b.roots(b.node({ name: '椅子' }, parts));
  const made = b.finish();
  return { bytes: glb(made.json, made.bin), seat: `parts/${parts[0]}`, back: `parts/${parts[1]}`, leg: `parts/${parts[2]}` };
}

async function page(t, bytes = room().bytes) {
  const e = await env(t, { 'a.glb': bytes });
  await e.open('a.glb');
  let n = 0;
  const id = () => e.id('a.glb');
  const model = async () => (await e.documents('a.glb')).get('model');
  const ask = async (body) => {
    const res = await e.ask('POST', `/files/${id()}/act`, { session: 's1', writeId: `w-${(n += 1)}`, stack: 'st', src: (await model()).src, ...body });
    const answer = await res.json();
    assert.equal(answer.error, undefined, answer.error?.message);
    return answer;
  };
  return Object.assign(e, {
    put: (set) => ask({ do: 'put', set }),
    undo: () => ask({ do: 'undo' }),
    redo: () => ask({ do: 'redo' }),
    async steps() {
      const { undo, redo } = await (await e.ask('GET', `/files/${id()}/steps?stack=st`)).json();
      return [undo?.say ?? null, redo?.say ?? null];
    },
    /** 助手改几项（和 artifact_write 走的是同一个缓冲层入口）。 */
    async agent(path, patch) {
      const data = (await e.documents('a.glb')).get(path);
      await e.buffer.write(id(), [{ op: 'set', path, data: { ...data, ...patch } }], { actor: 'agent', session: 's2' });
    },
    async written() {
      await e.buffer.flush(id());
      return readGlb(await e.disk('a.glb')).json;
    },
    version: async () => (await e.buffer.snapshot(id())).version,
  });
}
const node = (json, name) => json.nodes.find((one) => one.name === name);

test('人挪、助手换色、人撤销：挪的回去，色还在；重做又挪过去', async (t) => {
  const made = room();
  const e = await page(t, made.bytes);
  await e.put({ [made.seat]: { 'move.1': 0.03 } });
  assert.deepEqual(await e.steps(), ['座面往上 3 厘米', null]);
  await e.agent(made.seat, { paint: { 0: { color: '#3355aa' } } });
  const back = await e.undo();
  assert.deepEqual(back.undone.skipped, []);
  let documents = await e.documents('a.glb');
  assert.deepEqual([documents.get(made.seat).move, documents.get(made.seat).paint], [undefined, { 0: { color: '#3355aa' } }]);
  let json = await e.written();
  assert.equal(node(json, '座面').translation?.[1] ?? 0, 0);
  assert.equal(json.materials.length, 2, '座面单抄一份料，颜色还在');
  assert.deepEqual(await e.steps(), [null, '座面往上 3 厘米']);
  await e.redo();
  documents = await e.documents('a.glb');
  assert.deepEqual([documents.get(made.seat).move, documents.get(made.seat).paint], [[0, 0.03, 0], { 0: { color: '#3355aa' } }]);
  json = await e.written();
  assert.equal(node(json, '座面').translation[1], 0.03);
});

test('各退各的：同一项助手后来改过，撤它说后来又改过，文件不动', async (t) => {
  const made = room();
  const e = await page(t, made.bytes);
  await e.put({ [made.seat]: { 'move.1': 0.03 } });
  await e.agent(made.seat, { move: [0, 0.5, 0] });
  const back = await e.undo();
  assert.deepEqual(back.undone.skipped.map(({ item, by, why }) => [item, by, why]), [['move.1', 'agent', '后来又改过']]);
  assert.deepEqual((await e.documents('a.glb')).get(made.seat).move, [0, 0.5, 0]);
});

test('一步叫什么', async (t) => {
  const made = room();
  const e = await page(t, made.bytes);
  const said = async (set) => {
    await e.put(set);
    return (await e.steps())[0];
  };
  assert.equal(await said({ [made.seat]: { rotate: [0, 15, 0] } }), '座面转了 15 度');
  assert.equal(await said({ [made.seat]: { 'paint.0.color': '#2244cc' } }), '座面换成蓝色');
  assert.equal(await said({ [made.back]: { 'move.0': -1.5 } }), '靠背挪了 1.5 米');
  assert.equal(await said({ [made.leg]: { 'move.2': 0.002 } }), '腿挪了 2 毫米');
  assert.equal(await said({ [made.leg]: { scale: 1.5 } }), '腿放大到 1.5 倍');
  assert.equal(await said({ [made.seat]: { 'move.1': 1 }, [made.back]: { 'move.1': 1 }, [made.leg]: { 'move.1': 1 } }), '3 件一起挪了');
  assert.equal(await said({ [made.seat]: { 'paint.0.color': '#cc2222' }, [made.back]: { 'paint.0.color': '#cc2222' } }), '2 件换成红色');
  assert.equal(await said({ [made.seat]: { 'paint.0.color': null } }), '座面换回原来的颜色');
  assert.equal(await said({ model: { scale: 0.5 } }), '整个模型缩小到 0.5 倍');
});

test('同名的几件说得出是哪一个，版本列表和撤销按钮说同一句，重开以后也一样', async (t) => {
  const made = room(['座面', '腿', '腿']);
  const e = await page(t, made.bytes);
  await e.put({ [made.leg]: { 'move.1': 1 } });
  assert.equal((await e.steps())[0], '腿 2 往上 1 米');
  const listed = async () => (await e.call('versions', { file: 'a.glb' })).versions.map(({ say }) => say).filter(Boolean);
  assert.deepEqual(await listed(), ['腿 2 往上 1 米']);
  await e.written();
  await e.restart();
  await e.open('a.glb');
  assert.equal((await e.steps())[0], '腿 2 往上 1 米');
});

test('上面整个转过、放大过：一步照画面上看到的说', async (t) => {
  const made = room();
  const e = await page(t, made.bytes);
  await e.put({ model: { rotate: [0, 90, 0] } });
  await e.put({ [made.seat]: { 'move.0': 1 } });
  assert.equal((await e.steps())[0], '座面挪了 1 米');
  await e.put({ model: { rotate: [0, 0, 0], scale: 2 } });
  await e.put({ [made.seat]: { 'move.1': 1 } });
  assert.equal((await e.steps())[0], '座面往上 2 米');
});

test('原件没了，撤不动的那一句说的是模型，文件不动', async (t) => {
  const made = room();
  const e = await page(t, made.bytes);
  await e.put({ [made.seat]: { 'move.1': 0.5 } });
  const written = await e.written();
  const src = (await e.documents('a.glb')).get('model').src;
  await unlink(join(e.state, 'files', e.id('a.glb'), 'matter', src));
  const back = await e.undo();
  assert.deepEqual([back.undone.done, back.undone.skipped.map(({ why }) => why)], [false, ['用到的模型不在了，或者坏了']]);
  assert.deepEqual(await e.written(), written);
});

test('外面换了文件：认得准的那一步照样退得回，认不准的那一步说清是哪一件，文件一个字节不动', async (t) => {
  const made = room();
  const e = await page(t, made.bytes);
  await e.put({ [made.seat]: { 'move.1': 0.5 } });
  await e.put({ [made.back]: { 'move.1': 0.5 } });
  await e.written();
  // 脚本把座面改了名、挪远了（认不回来了），靠背一样没动。
  const disk = await e.disk('a.glb'), { json } = readGlb(disk);
  Object.assign(node(json, '座面'), { name: '别的', translation: [10, 0, 0] });
  await e.replace('a.glb', rewritten(disk, json));
  assert.deepEqual(await e.steps(), ['靠背往上 50 厘米', null]);
  const first = await e.undo();
  assert.deepEqual([first.undone.done, first.undone.skipped], [true, []]);
  let now = await e.written();
  assert.equal(worlds(now).get(now.nodes.indexOf(node(now, '靠背')))[13], 0, '靠背摆回原处');
  assert.deepEqual(node(now, '别的').translation, [10, 0, 0], '脚本改的还在');
  assert.deepEqual(await e.steps(), ['座面往上 50 厘米', '靠背往上 50 厘米']);
  const [before, version] = [await e.disk('a.glb'), await e.version()];
  const second = await e.undo();
  assert.equal(second.undone.done, false);
  assert.deepEqual(second.undone.skipped.map(({ name, by, why }) => [name, by, why]), [['座面', 'external', '文件换过，说不准是哪一件']]);
  assert.equal(await e.version(), version);
  await e.buffer.flush(e.id('a.glb'));
  assert.ok((await e.disk('a.glb')).equals(before), '文件一个字节不动');
});

test('关掉重开：能退能重做的还是那几步，话也一样', async (t) => {
  const made = room();
  const e = await page(t, made.bytes);
  await e.put({ [made.seat]: { 'move.1': 0.03 } });
  await e.put({ [made.back]: { 'paint.0.color': '#2244cc' } });
  await e.agent(made.leg, { scale: 2 });
  await e.put({ [made.seat]: { 'move.1': 0.5 }, [made.back]: { 'move.1': 0.5 } });
  await e.undo();
  const live = await e.steps();
  assert.deepEqual(live, ['靠背换成蓝色', '2 件一起挪了']);
  await e.written();
  await e.restart();
  await e.open('a.glb');
  assert.deepEqual(await e.steps(), live);
  await e.undo();
  assert.deepEqual(await e.steps(), ['座面往上 3 厘米', '靠背换成蓝色']);
});

test('老样子记下的升上来：人的一步里没有认的那半，撤了认的还是现在认的', async (t) => {
  const made = room();
  const old = (bytes) => {
    const { json, bin } = readGlb(bytes);
    const sha = (one) => createHash('sha256').update(one).digest('hex');
    return { documents: tableOf(json, { src: sha(bytes), form: sha(formOf(json)), bin, hash: sha }), viewOnly: { message: '只能看', saveAs: false } };
  };
  const format = { ...threeDFormat, parse: old, refresh: undefined };
  const e = await env(t, { 'a.glb': made.bytes }, { format });
  await e.open('a.glb');
  await e.buffer.close();
  Object.assign(format, { parse: threeDFormat.parse, refresh: threeDFormat.refresh });
  await e.restart();
  await e.open('a.glb');
  let n = 0;
  const act = async (body) => {
    const src = (await e.documents('a.glb')).get('model').src;
    return (await e.ask('POST', `/files/${e.id('a.glb')}/act`, { session: 's1', writeId: `w-${(n += 1)}`, stack: 'st', src, ...body })).json();
  };
  await act({ do: 'put', set: { [made.seat]: { 'move.1': 0.5 } } });
  assert.deepEqual((await act({ do: 'undo' })).undone.skipped, []);
  const documents = await e.documents('a.glb');
  assert.deepEqual([documents.get('model').rules, documents.get(made.seat).move, Array.isArray(documents.get(made.seat).looks)], [RULES, undefined, true]);
  await e.buffer.flush(e.id('a.glb'));
  assert.ok((await e.disk('a.glb')).equals(made.bytes), '全退回去，原件原样');
});

test('小于一步、带零头的数来回撤、重做：记下的总在步长上；表里还有改动，文件就一定不是原件那份', async (t) => {
  const r = random(7);
  for (const unit of [0.01, 1, 30]) { // 步长照模型大小定，三种大小各走一遍
    const made = room(undefined, unit), e = await page(t, made.bytes), size = sizeOf((await e.documents('a.glb')).get('model'));
    const paths = [made.seat, made.back, 'model'], seen = { edited: 0, bare: 0 };
    for (let n = 0; n < 36; n += 1) {
      const what = r.pick(['put', 'put', 'undo', 'undo', 'redo', 'agent']);
      const value = () => r.pick([1e-7, 4e-6, 1.23456789e-4, 0.0123456789, 0]) * size * r.pick([1, -1]);
      if (what === 'put') await e.put({ [r.pick(paths)]: { [`move.${r.int(3)}`]: value(), ...(r.chance(0.3) ? { scale: 1 + r.pick([1e-7, 1.2345678e-3]) } : {}) } });
      else if (what === 'agent') {
        const part = (await e.call('read', { file: 'a.glb' }, 's2')).parts.find((one) => one.at.includes(`#${made.seat}「`));
        assert.equal((await e.call('write', { file: 'a.glb', writes: [{ op: 'update', path: made.seat, patch: { move: [value(), value(), 0] }, ifMatch: part.hash }] }, 's2')).written, true);
      } else await e[what]();
      const documents = await e.documents('a.glb');
      for (const [path, data] of documents) assert.deepEqual(data, tidy(data, size), `${unit} 第 ${n} 步 ${what} ${path}`);
      await e.buffer.flush(e.id('a.glb'));
      const edited = editsByPath(documents).size > 0;
      assert.equal((await e.disk('a.glb')).equals(made.bytes), !edited, `${unit} 第 ${n} 步 ${what}`);
      seen[edited ? 'edited' : 'bare'] += 1;
    }
    assert.ok(seen.edited > 5 && seen.bare > 0, JSON.stringify(seen));
    await e.close();
  }
});
